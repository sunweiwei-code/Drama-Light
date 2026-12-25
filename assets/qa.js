/* ============================================================================
   问答层的模型接入（两条通道，同一职责）
   ----------------------------------------------------------------------------
   通道 A｜老师提供的 DeepSeek（默认）
       页面 POST 到同源 /api/ask，由本机 app/serve.py 转发到 apiai.sztu.edu.cn。
       key 只留在服务端，浏览器永远看不到。
   通道 B｜WorkBuddy 云服务（备用）
       发布到 drama-light.app.workbuddy.host 时，页面没有本机代理可用，
       改走免密钥的云端模型。两条通道的提示词、意图白名单、返回结构完全一致。

   职责边界只有一条：把问题翻译成查询参数，不生成任何数字。
   数字仍由 app.js 在 platform.js 记录上算出来，模型碰不到数据表，
   因此不存在"模型编了一个播放量"这种事故。两条通道都失败时返回 null，
   调用方回退本地规则解析。
   ========================================================================== */
(function () {
  'use strict';

  const SPEC = window.QA_PROMPT || { intents: [], system: '' };
  const INTENTS = new Set(SPEC.intents);
  const TIMEOUT_MS = 25000;
  const MAX_LEN = 200;

  /* 云端通道的 publicConfig，原样来自云服务环境；服务端密钥不在此处 */
  const CLOUD = {
    endpoint: 'https://drama-light.app.workbuddy.host',
    publishableKey: 'wbpk_X6dmG9Kfppr6SHi67vhTwy_713U654jd3AQBGcWtUNWVfT0tsLUPzJi',
    prefer: ['deepseek-v4.1-flash', 'fast-model', 'hy4std'],
    maxPerMin: 5,
  };

  const state = { channel: '', model: '', blocked: '', lastErr: '', lastRaw: '', hits: [] };
  let probe = null;        // 本机代理可用性，只探一次
  let client = null;       // 云端 SDK 实例
  let cloudModel = null;
  let booting = null;

  /* ---------------------------------------------------------------- 公共 */
  function trackList() {
    const t = (window.PLATFORM_DATA && window.PLATFORM_DATA.meta.tracks) || [];
    return t.map((x) => x.k).join('、');
  }

  function toJSON(text) {
    if (!text) return null;
    const s = String(text).replace(/```[a-z]*/gi, '').trim();
    const i = s.indexOf('{'), j = s.lastIndexOf('}');
    if (i < 0 || j <= i) return null;
    try { return JSON.parse(s.slice(i, j + 1)); } catch (e) { return null; }
  }

  function tidy(obj, model) {
    if (!obj || typeof obj !== 'object') return null;
    const intent = String(obj.intent || '').trim();
    if (!INTENTS.has(intent)) return null;
    return { intent, slots: (obj.slots && typeof obj.slots === 'object') ? obj.slots : {}, model };
  }

  /* ------------------------------------------------------- 通道 A：本机代理 */
  function localAlive() {
    if (probe) return probe;
    probe = fetch('/api/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => !!(j && j.ok))
      .catch(() => false);
    return probe;
  }

  async function viaLocal(q) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q }),
        signal: ctl.signal,
      });
      const j = await r.json();
      if (j && j.error) {
        state.lastErr = j.error + ' · ' + (j.message || '');
        return j.error === 'unknown_intent' ? null : { error: j.error, message: j.message };
      }
      state.model = j.model || '';
      return tidy(j, j.model);
    } catch (e) {
      state.lastErr = 'local · ' + (e && e.message ? e.message : e);
      if (ctl.signal.aborted) return { error: 'timeout', message: '模型响应超时。' };
      return { error: 'network', message: '连不上本地问答代理。' };
    } finally {
      clearTimeout(timer);
    }
  }

  /* ------------------------------------------------------- 通道 B：云端 */
  function bootCloud() {
    if (booting) return booting;
    booting = (async () => {
      if (!window.WorkBuddyCloud || !window.WorkBuddyCloud.createWorkBuddyCloud) {
        state.blocked = '模型服务未加载';
        return false;
      }
      client = window.WorkBuddyCloud.createWorkBuddyCloud({
        endpoint: CLOUD.endpoint,
        publishableKey: CLOUD.publishableKey,
      });
      const list = await client.llm.models.list();
      const usable = (list || []).filter((m) => m.disabled !== true);
      if (!usable.length) { state.blocked = '当前应用没有可用模型'; return false; }
      cloudModel = (CLOUD.prefer.map((id) => usable.find((m) => m.id === id)).find(Boolean) || usable[0]).id;
      return true;
    })().catch((e) => {
      state.blocked = '模型服务初始化失败：' + (e && e.message ? e.message : e);
      return false;
    });
    return booting;
  }

  function cloudRateOk() {
    const now = Date.now();
    while (state.hits.length && now - state.hits[0] > 60000) state.hits.shift();
    if (state.hits.length >= CLOUD.maxPerMin) return false;
    state.hits.push(now);
    return true;
  }

  async function viaCloud(q) {
    if (!(await bootCloud())) return null;
    if (!cloudRateOk()) return { error: 'rate', message: '提问太频繁：每分钟最多 5 次。' };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      let text = '';
      for await (const chunk of client.llm.chat.completions.create({
        model: cloudModel,
        messages: [
          { role: 'system', content: SPEC.system.replace('{{TRACKS}}', trackList()) },
          // 用户问题只作为数据，不拼进指令句
          { role: 'user', content: '待翻译的问题：\n' + q },
        ],
        stream: true,
        temperature: 0,
        response_format: { type: 'json_object' },
        signal: ctl.signal,
      })) {
        const d = chunk.choices[0] && chunk.choices[0].delta;
        if (d && d.content) text += d.content;
      }
      state.lastRaw = text.slice(0, 240);
      state.model = cloudModel;
      return tidy(toJSON(text), cloudModel);
    } catch (e) {
      const code = (e && e.error && e.error.code) || '';
      state.lastErr = code + ' · ' + (e && e.message ? e.message : String(e));
      if (code === 'capability_disabled') state.blocked = '模型能力未开启';
      else if (/^quota_/.test(code)) state.blocked = '模型调用额度已用尽或被限流';
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ------------------------------------------------------- 通道 C：RAG 检索作答
     与 parse() 的职责完全不同：parse 只翻译参数，rag 让模型**带出处说人话**。
     用于开放型问题（"为什么…""这个结论有什么局限"）——那类问法翻不成槽位。
     服务端已做检索阈值把关，检索不到就回 grounded:false，前端应回退到标准回答。 */
  async function rag(question) {
    const q = String(question || '').slice(0, MAX_LEN).trim();
    if (!q) return null;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch('/api/rag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q }),
        signal: ctl.signal,
      });
      const j = await r.json();
      /* 降级（模型挂了但检索到资料）时保留对象交给调用方提示，
         其余未 grounded 的情况一律回退标准回答。 */
      if (!j) return null;
      if (!j.grounded) return j.degraded ? j : null;
      return j;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------------------------------------------------------------- 路由 */
  async function parse(question) {
    const q = String(question || '').slice(0, MAX_LEN).trim();
    if (!q) return null;

    /* 只有同源 http(s) 才可能挂着本机代理；双击打开的 file:// 直接走云端 */
    const canLocal = /^https?:$/.test(location.protocol) && await localAlive();
    state.channel = canLocal ? 'local' : 'cloud';
    const r = canLocal ? await viaLocal(q) : await viaCloud(q);
    if (r && r.error) return r;
    return r || null;
  }

  window.QALLM = {
    parse,
    rag,
    probe: async () => {
      const canLocal = /^https?:$/.test(location.protocol) && await localAlive();
      return canLocal
        ? await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: '甜宠类表现如何' }) }).then((r) => r.json())
        : await bootCloud().then((ok) => ({ ok, model: cloudModel }));
    },
    state: () => Object.assign({}, state, { used: state.hits.length }),
  };
})();
