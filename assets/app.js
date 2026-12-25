/* ============================================================================
   应用层：状态、筛选、聚合、渲染、问数
   ========================================================================== */
(function () {
  const D = window.PLATFORM_DATA;
  const R = D.records;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  const S = {
    view: 'overview',
    cat: 'all',
    radar: [],
    word: null,
    point: null,
    craft: { cat: null, dur: 8, series: 0, ai: 1 },
    rendered: {},
  };

  /* ------------------------------------------------------------ 工具 */
  const median = (a) => {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const quantile = (a, q) => {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    const p = (s.length - 1) * q;
    const lo = Math.floor(p), hi = Math.ceil(p);
    return s[lo] + (s[hi] - s[lo]) * (p - lo);
  };
  const fmt = (n) => {
    n = Number(n) || 0;
    /* 小数点后恰好是 0 时不留".0"：1.0 万 对轴刻度是噪声，1 万 才是刻度该有的样子。
       非整数值（1.3 万、8.5 万）照旧保留一位。
       万位改保留两位有效小数：原来 32696 会被四舍五入成「2.9 万」(29000)，
       在只有 14 条样本的时段结论上误差 11%，足以改变读法。 */
    const trim = (s) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);
    if (n >= 1e8) return trim((n / 1e8).toFixed(n >= 1e9 ? 0 : 2)) + ' 亿';
    if (n >= 1e4) return trim((n / 1e4).toFixed(2)) + ' 万';
    return Math.round(n).toLocaleString();
  };
  const pct = (v, d = 1) => (v * 100).toFixed(d) + '%';
  const sum = (a) => a.reduce((x, y) => x + y, 0);

  /* 结论里必须分清两件事：哪些是数据直接算出来的，哪些是我们对数据的读法。
     后者一律用 .guess 包起来（左侧虚线 + 「推断」标签），
     既是给读者交代，也是提醒自己不要把猜测写成事实。 */
  const guess = (t) => `<span class="guess">${t}</span>`;

  /* HTML 转义。用户输入、模型输出一律经过这里再进 innerHTML——
     其余文案是模板内自己拼的，可以带 <b>/<em>。 */
  const esc = (s) => String(s == null ? '' : s)
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* 只保留题材这一个筛选维度。制作方式（AI／手搓）不再作为筛选项：
     六个主要题材的 AI 占比多在五到八成，再切一刀每类只剩几十条，
     算出来的中位数由三五条记录决定，看上去专业，实际不可用。 */
  function base(pool) {
    return (pool || R).filter((r) => S.cat === 'all' || r.k === S.cat);
  }

  function byCat(rows, key) {
    const f = key || 'k';
    const m = new Map();
    rows.forEach((r) => {
      const v = r[f];
      let d = m.get(v);
      if (!d) { d = { c: v, k: v, n: 0, play: 0, plays: [], ai: 0 }; m.set(v, d); }
      d.n++; d.play += r.p; d.plays.push(r.p); d.ai += r.g;
    });
    const out = Array.from(m.values());
    out.forEach((d) => { d.med = median(d.plays); d.ai /= d.n; d.total = rows.length; });
    return out.sort((a, b) => b.n - a.n);
  }

  /* 题材按内容类型上色：剧情=蓝、教程=青、颜值=暖、解说=玫 */
  const ROLE_TONE = { '剧情正片': '#3a6ea5', '制作教程': '#2aa79b', '颜值氛围': '#c08552', '解说资讯': '#d2698a' };
  const toneOf = (name) => {
    if (name === BASE_K) return '#c3c9d0';        // 基准池：灰，与可选题材区分
    if (ROLE_TONE[name]) return ROLE_TONE[name];
    if (name.startsWith('剧集·')) return ROLE_TONE['剧情正片'];
    return '#3a6ea5';
  };
  /* 显示名：题材键统一带“剧集·”前缀，基准池的键叫“剧集·泛剧情”，都不适合直接给读者看 */
  const nameOf = (k) => (k === BASE_K ? '基准池' : String(k).replace(/^剧集·/, ''));

  function gini(plays) {
    const s = plays.slice().sort((a, b) => a - b);
    const n = s.length, all = sum(s);
    if (!n || !all) return 0;
    let acc = 0;
    s.forEach((v, i) => { acc += (i + 1) * v; });
    return (2 * acc) / (n * all) - (n + 1) / n;
  }

  /* step=100：洛伦兹曲线末端是悬崖，50 个等距点意味着 x 只有 2,4,…,98,100，
     根本没有 x=99 —— 而图注要标「前 1%」，前 1% 的位置落在一段插值直线中间，
     属于虚假精度，标注点也会因此落不到线上。改成 100 个点，x=99 真实存在。 */
  function lorenz(plays, step = 100) {
    const s = plays.slice().sort((a, b) => a - b);
    const total = sum(s) || 1;
    const out = [];
    let acc = 0;
    const marks = new Set();
    for (let i = 1; i <= step; i++) marks.add(Math.round((i / step) * s.length));
    for (let i = 0; i < s.length; i++) {
      acc += s[i];
      if (marks.has(i + 1)) out.push([+((i + 1) / s.length * 100).toFixed(2), +(acc / total * 100).toFixed(2)]);
    }
    return out;
  }

  function monthRows(rows) {
    const pool = rows.filter((r) => r.pn === 1);
    const m = new Map();
    pool.forEach((r) => {
      let d = m.get(r.m);
      if (!d) { d = { m: r.m, n: 0, plays: [], ai: 0 }; m.set(r.m, d); }
      d.n++; d.plays.push(r.p); d.ai += r.g;
    });
    return Array.from(m.values()).sort((a, b) => a.m.localeCompare(b.m)).map((d) => ({
      m: d.m, n: d.n, med: median(d.plays), ai: d.ai / d.n,
    }));
  }

  const BUCKETS = [[0, 1], [1, 3], [3, 5], [5, 10], [10, 20], [20, 40], [40, 1e9]];
  const BLABEL = ['<1', '1–3', '3–5', '5–10', '10–20', '20–40', '≥40'];
  function durationStats(rows) {
    return BUCKETS.map(([lo, hi], i) => {
      const v = rows.filter((r) => r.d >= lo && r.d < hi).map((r) => r.p);
      return {
        label: BLABEL[i] + (i === BLABEL.length - 1 ? ' 分钟' : ''),
        n: v.length, med: median(v),
        q1: quantile(v, 0.25), q3: quantile(v, 0.75),
        min: v.length ? Math.max(1, quantile(v, 0.02)) : 1,
        max: v.length ? quantile(v, 0.98) : 1,
      };
    }).filter((d) => d.n >= 5);
  }

  /* ------------------------------------------------------------ 计数动画 */
  /* ?still=1：跳过数字滚动，用于截图与打印（无头环境下 rAF 会被节流，动画会停在中间值） */
  const STILL = /(^|[?&])still=1/.test(location.search);

  function countUp(el, target, render) {
    /* 同一个元素可能被连续重绘（切筛选、切页），用令牌作废旧动画，
       否则上一轮的收尾定时器会把新数字覆盖回旧值 */
    const token = (el.__cu = (el.__cu || 0) + 1);
    const apply = (v) => { if (el.__cu === token) el.textContent = render(v); };
    if (STILL) { apply(target); return; }
    const t0 = performance.now(), dur = 950;
    const from = 0;
    function tick(t) {
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      apply(from + (target - from) * e);
      if (k < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
    /* 兜底：某些环境（后台标签、无头浏览器）rAF 会被节流，
       动画停在中途会显示错的数字——到点直接落最终值 */
    setTimeout(() => apply(target), dur + 150);
  }

  /* ------------------------------------------------------------ ① 总览 */
  function renderOverview() {
    const rows = base();
    const plays = rows.map((r) => r.p);
    const med = median(plays);

    const aiShare = rows.filter((r) => r.g).length / rows.length;
    $('#n-mix').textContent = 'n ' + rows.length.toLocaleString();
    $('#n-trend').textContent = 'n ' + rows.filter((r) => r.pn).length.toLocaleString();
    $('#n-ai').textContent = 'n ' + rows.filter((r) => r.pn).length.toLocaleString();

    /* 各题材作品数：恢复模块一 Q1 左侧的横向条形图（与环形图并列）。
       基准池用灰色，其余题材按题材上色；catBar 内部按数量升序，视觉上最多的一条在最上方。 */
    const catRows = byCat(rows);
    CH.catBar($('#c-cat'), catRows.map((d) => Object.assign({ tone: toneOf(d.c) }, d)));
    $('#n-cat').textContent = 'n ' + rows.length.toLocaleString() + ' · ' + catRows.length + ' 个题材';

    const mix = [
      { name: 'AI · 单集', value: rows.filter((r) => r.g && !r.s).length },
      { name: 'AI · 合集', value: rows.filter((r) => r.g && r.s).length },
      { name: '手搓 · 单集', value: rows.filter((r) => !r.g && !r.s).length },
      { name: '手搓 · 合集', value: rows.filter((r) => !r.g && r.s).length },
    ];
    CH.donut($('#c-mix'), mix, '样本总量', rows.length.toLocaleString() + ' 条');

    const mr = monthRows(rows);
    CH.monthTrend($('#c-trend'), mr);
    CH.aiArea($('#c-ai'), mr);

    /* ---- 结论：每组图的 SO WHAT ---- */
    const first = mr[0] || { n: 0, med: 0, ai: 0 }, last = mr[mr.length - 1] || { n: 0, med: 0, ai: 0 };
    const aiMed = median(rows.filter((r) => r.g).map((r) => r.p));
    const huMed = median(rows.filter((r) => !r.g).map((r) => r.p));
    $('#fr-ai').innerHTML = (aiShare * 100).toFixed(1) + '<span class="fu">%</span>';
    $('#fr-med').innerHTML = fmt(med) + '<span class="fu">次</span>';
    /* 用“倍”而不是“×”：客户不需要先认出乘号再换算 */
    $('#fr-gap').innerHTML = (aiMed && huMed)
      ? (huMed / aiMed).toFixed(1) + '<span class="fu">倍</span>' : '—';
    $('#fr-ai-n').innerHTML = `${rows.length.toLocaleString()} 条样本中<br>由 AI 生成的比例`;

    const mixTop = mix.slice().sort((a, b) => b.value - a.value);
    const share = (v) => pct(v / (rows.length || 1));
    /* 题材作品数只给供给前三位，不做四象限式的解读（那属于模块二） */
    const baseRow = catRows.find((d) => d.k === BASE_K);
    const topCats = catRows.filter((d) => d.k !== BASE_K).slice(0, 3);
    const catLine = (S.cat === 'all' && topCats.length)
      ? `题材上，${baseRow ? `题材不可辨的基准池 ${baseRow.n.toLocaleString()} 条；` : ''}${topCats.map((d) => `<b>${nameOf(d.k)}</b>（${d.n.toLocaleString()} 条）`).join('、')} 是作品数最多的三类内容。`
      : '';
    $('#nt-ov1').innerHTML = `${catLine}
      当前范围内共 <b>${rows.length.toLocaleString()}</b> 条剧集内容，
      其中 <b>${mixTop[0].name}</b> 最多（${mixTop[0].value.toLocaleString()} 条，占 <b>${share(mixTop[0].value)}</b>），
      <b>${mixTop[3].name}</b> 最少（${mixTop[3].value.toLocaleString()} 条，占 ${share(mixTop[3].value)}）；
      AI 生成内容合计 <b>${(aiShare * 100).toFixed(1)}%</b>，合集占全部内容的 <b>${share(rows.filter((r) => r.s).length)}</b>。
      ${guess('AI 与手搓都同时出现在单集和合集两种形态中，差别更多体现在数量结构上：制作门槛、更新节奏与受众预期不同，两类内容各自占据了不同的供给位置。')}`;

    /* "增至"曾经是写死的：月度条数从 23 变成 22 时，句子变成"由 23 条增至 22 条"，
       读者一眼看出前后矛盾。方向和幅度都由数据决定。 */
    const dN = (last.n - first.n) / (first.n || 1);
    /* 5% 以内视作持平：561 → 575 只是 +2.5%，说"增至"会让人以为涨了不少 */
    const nTrend = dN > 0.05 ? `由 <b>${first.n}</b> 条增至 <b>${last.n}</b> 条`
      : dN < -0.05 ? `由 <b>${first.n}</b> 条降至 <b>${last.n}</b> 条`
      : `基本持平（${first.n} 条 → ${last.n} 条）`;
    const dAi = last.ai - first.ai;
    const aiTrend = dAi > 0.005 ? '升至' : dAi < -0.005 ? '降至' : '持平于';
    $('#nt-ov3').innerHTML = `1 月至 ${last.m.slice(5)} 月，月度样本中的作品量${nTrend}，
      播放中位数由 <b>${fmt(first.med)}</b> 变为 <b>${fmt(last.med)}</b>；同期 AI 生成内容占比由
      <b>${pct(first.ai)}</b> ${aiTrend} <b>${pct(last.ai)}</b>。
      ${last.med < first.med
        ? '样本内的作品量与单条播放的中位数反向变化，内容变多并未带来同等幅度的播放增长。'
        : '样本内的作品量与单条播放的中位数同向变化。'}
      每月采集配额相近，柱高受当月剧集占比影响，该变化不宜直接解读为全平台增速。
      ${guess(dAi > 0.005
        ? 'AI 占比的抬升，可能与生成工具的单价下降、批量生产流程趋于成熟有关；也可能只是检索排序把近期 AI 内容排得更靠前，两种解释都只能算推测。'
        : dAi < -0.005
          ? 'AI 占比回落，可能是平台对 AI 内容的分发做了限制，也可能是观众对模板化内容产生疲劳、手工制作重新获得流量。'
          : 'AI 占比在这一区间基本稳定，说明生产方式的结构已经进入一个相对固定的状态。')}`;

  }
  const mean = (a) => (a.length ? sum(a) / a.length : 0);

  /* ------------------------------------------------------------ ② 罗盘 */
  function renderCompass() {
    const rows = base();
    const catRows = byCat(rows);
    /* 进图条件只有一条：样本量 ≥ MIN_SHOW。
       这里曾经还要 `isFeatured(d.c) || d.c === BASE_K`——那是"谁参与排名"的规则，
       被误用到"谁画得出来"上，结果选中校园青春（198 条，够样本但排不进前 6）时
       过滤后一个点不剩，整张图变成「n 0」的白板。 */
    const shown = catRows.filter((d) => d.n >= MIN_SHOW);
    /* 参考线固定用全量的对比池（样本 ≥100 条的 8 个题材）算，不跟着筛选走。
       两个理由：选中单一题材时中位线会等于它自己，象限就成了废话；
       而 meta.tracks 里的 n / med 是全样本口径，不受左侧筛选影响。 */
    const refTracks = (D.meta.tracks || []).filter((t) => isFeatured(t.k));
    const refN = median(refTracks.map((t) => t.n)), refP = median(refTracks.map((t) => t.med));
    CH.quadrant($('#c-quad'), shown, { n: refN, med: refP }, toneOf);
    const shownN = shown.reduce((a, b) => a + b.n, 0);
    const hiddenN = HIDDEN_TRACKS.reduce((a, b) => a + b.n, 0);
    $('#n-quad').textContent = 'n ' + shownN.toLocaleString() +
      (S.cat === 'all'
        ? (hiddenN ? ` · 另 ${hiddenN} 条未入图` : '')
        : ' · 中位线不随筛选变动');
    /* 图注里的排除名单也从数据里取：写死「都市职场 97」这种数字，
       下次重建数据变了没人会记得回来改。 */
    const quadNote = $('#quad-note');
    if (quadNote) {
      quadNote.textContent = `未筛选时显示样本 ≥${MIN_SHOW} 条的 ${SHOW_TRACKS.filter((t) => !t.baseline).length} 个题材与基准池` +
        (HIDDEN_TRACKS.length
          ? `；${HIDDEN_TRACKS.map((t) => `${nameOf(t.k)} ${t.n} 条`).join('、')}，这 ${HIDDEN_TRACKS.length} 个题材样本不足 ${MIN_SHOW} 条，未单列（仍计入合计）`
          : '') +
        `。选择某一题材后图里只保留该点。灰色「基准池」为题材未标注的混合内容，仅作位置参照，不参与中位线与题材比较。`;
    }

    /* 雷达：默认「全部题材」几条线同图，点标签单独看某一题材（其余转灰作参照）。
       百分位池固定取入选题材的全量数据，不跟顶部筛选走——
       否则只筛一个题材时"排名池"里只剩它自己，六个维度全是 50 分，
       会画成一个漂亮的正六边形：看着像结论，其实是除零的副产品。 */
    const dims = ['作品量', '播放中位', '互动率', '合集率', 'AI 占比', '时长中位'];
    const stats = RADAR_POOL.map((t) => {
      const rs = R.filter((r) => r.k === t.k);
      return {
        c: t.k,
        v: [t.n, t.med, median(rs.map((r) => r.ir || 0)),
          rs.filter((r) => r.s).length / t.n, t.ai, median(rs.map((r) => r.d))],
      };
    });
    const pctRank = (i) => {
      const vals = stats.map((s) => s.v[i]);
      return stats.map((s) => {
        const below = vals.filter((v) => v < s.v[i]).length;
        const same = vals.filter((v) => v === s.v[i]).length;
        return ((below + same / 2) / vals.length) * 100;
      });
    };
    const ranks = dims.map((_, i) => pctRank(i));
    const PALETTE = ['#1d6ab0', '#2aa79b', '#d2698a', '#c08552', '#7b7fae', '#5d8fa0', '#8a6fb0', '#b0834a'];
    /* 标签可多选：空数组代表「全部题材」。勾一个就只亮它，勾多个就几条彩色并列，
       未勾选的仍留在图上当灰底参照——删掉的话读数的人没法判断"这条线算高还是算低"。 */
    const sel = S.radar;
    const pickBox = $('#radar-pick');
    pickBox.innerHTML = [`<button class="chip ${sel.length ? '' : 'on'}" data-c="all">全部题材</button>`]
      .concat(RADAR_POOL.map((t) => `<button class="chip ${sel.includes(t.k) ? 'on' : ''}" data-c="${t.k}">${nameOf(t.k)}</button>`))
      .join('');
    $$('.chip', pickBox).forEach((b) => {
      b.onclick = () => {
        const c = b.dataset.c;
        /* 点「全部题材」清空勾选；点已选中的题材取消它；点到空集时自动回到全部 */
        if (c === 'all' || sel.includes(c)) S.radar = sel.filter((x) => x !== c);
        else S.radar = [...sel, c];
        renderCompass();
      };
    });
    const series = stats.map((s, k) => ({
      name: nameOf(s.c),
      values: ranks.map((r) => +r[k].toFixed(1)),
      color: PALETTE[k % PALETTE.length],
      dim: sel.length > 0 && !sel.includes(s.c),
    }));
    CH.radar($('#c-radar'), dims, series);

    /* 发布节律：按 6 小时合并成 4 个时段（凌晨/上午/下午/夜间）。
       按 24 小时铺开时每格只剩两百来条，个别格甚至个位数，中位数上下乱跳，
       读起来像噪声；合并成 4 段后每格样本足够厚，节律才看得出来。 */
    // 只取剧情正片：教程/颜值/解说的发布习惯本来就不同，混进来等于把三种节律平均掉
    const heatRows = rows.filter(isDrama);
    /* 周一到周日，最后一项是 0：数据用 0 表示周日，写成 7 会让这一行永远是空的 */
    const weeks = [1, 2, 3, 4, 5, 6, 0];
    const slots = [0, 1, 2, 3];
    const slotOf = (h) => Math.floor(h / 6);
    const cells = [];
    weeks.forEach((w) => slots.forEach((s) => {
      const v = heatRows.filter((r) => r.w === w && slotOf(r.h) === s).map((r) => r.p);
      cells.push({ v: v.length >= 5 ? median(v) : 0, n: v.length });
    }));
    /* 色阶上限按 P90 截断。曾有一格播放中位 65 万（单条爆款），线性色阶把其余格子
       压成近乎白色——看上去跟"图是空的"一模一样，这才是"点进去是空白"的第二个原因。
       截断后超过上限的格统一取最深色，正好是最该被看到的那几格。 */
    const nz = cells.map((c) => c.v).filter((v) => v > 0).sort((a, b) => a - b);
    const mx = nz.length ? nz[Math.floor(nz.length * 0.9)] : 1;
    CH.heat($('#c-heat'), weeks, slots, cells, mx, {
      labels: ['凌晨 0–6', '上午 6–12', '下午 12–18', '夜间 18–24'],
    });
    $('#n-heat').textContent = 'n ' + heatRows.length.toLocaleString() + ' · 每 6 小时合并';
    /* 结论块要同时交代雷达和这张热力图：原来只写雷达，读者会以为那段话也在解释时段分布。
       这里把最高/最低格先算出来，文案跟着数据走，不写死"周末晚上最好"这种结论。 */
    let bestCell = null, worstCell = null;
    cells.forEach((c, i) => {
      /* 夜间段每格不足 80 条，中位数容易被一两条高播放作品带跑，
         这里只让样本 ≥100 的格参与"最高/最低"的比较 */
      if (c.n < 100) return;
      if (!bestCell || c.v > bestCell.v) bestCell = { v: c.v, n: c.n, i };
      if (!worstCell || c.v < worstCell.v) worstCell = { v: c.v, n: c.n, i };
    });
    const cellName = (i) => `${['周一', '周二', '周三', '周四', '周五', '周六', '周日'][Math.floor(i / 4)]}${
      ['凌晨', '上午', '下午', '夜间'][i % 4]}`;

    // 时长
    /* 只统计单集：标题问的是单集时长，合集一条对应整部剧，混进来会把长区间的播放拉低，
       却不能说明"这个时长好不好"。 */
    /* 与 Q1、Q2 同源：都限定在剧集内容，页内不再出现第三套样本口径 */
    const singleRows = rows.filter((r) => !r.s && isDrama(r));
    const ds = durationStats(singleRows);
    CH.durationBox($('#c-dur'), ds.map((d) => d.label), ds);
    $('#n-dur').textContent = 'n ' + ds.reduce((a, b) => a + b.n, 0).toLocaleString();
    const best = ds.slice().sort((a, b) => b.med - a.med)[0];
    /* 对照值必须同池：单集已限定剧集内容，合集也不能掺教程、颜值、解说 */
    const seriesMed = median(rows.filter((r) => r.s && isDrama(r)).map((r) => r.p));
    $('#dur-read').innerHTML = `单集中，播放中位数最高的时长区间为 <strong>${best ? best.label + ' 分钟' : '—'}</strong>，
      中位数为 <strong>${fmt(best ? best.med : 0)}</strong> 次（样本 ${best ? best.n : 0} 条）。
      作为对照，合集单条的播放中位数为 <strong>${fmt(seriesMed)}</strong> 次——合集一条对应整部剧，不宜与单集直接比较。
      ${best && best.n < 50 ? '<span style="color:#8a5a2b">该区间样本不足 50 条，中位数波动较大，仅供参考。</span>' : ''}`;

    /* ---- 结论 ---- */
    const nMed = refN, pMed = refP;
    /* 基准池只画在图上作参照，不参与"哪一侧是哪些题材"的判断——
       它不是题材，是没标出题材的那一堆，拿它当类别排序会得出错误结论。 */
    const ranked = shown.filter((d) => d.c !== BASE_K);
    const blue = ranked.filter((d) => d.n <= nMed && d.med >= pMed).sort((a, b) => b.med - a.med);
    const red = ranked.filter((d) => d.n >= nMed && d.med <= pMed).sort((a, b) => b.n - a.n);
    $('#nt-cp1').innerHTML = ranked.length >= 2
      ? `以作品数量与播放中位数的中位线划分，${ranked.length} 个题材中 <b>内容少 · 播放高</b>的有 ${blue.length} 个：${blue.map((d) => `<b>${nameOf(d.c)}</b>`).join('、') || '无'}；
         <b>内容多 · 播放低</b>一侧为 ${red.map((d) => nameOf(d.c)).join('、') || '无'}；
         ${(() => {
           const rest = ranked.filter((d) => !blue.includes(d) && !red.includes(d));
           if (!rest.length) return `${ranked.length} 个题材全部落在对角线两侧。`;
           return `其余 ${rest.map((d) => `<b>${nameOf(d.c)}</b>（${d.n >= nMed ? '内容多' : '内容少'} · ${d.med >= pMed ? '播放高' : '播放低'}）`).join('、')} 分列另外两个象限。`;
         })()}
         象限依据样本 ≥${MIN_SHOW} 条的 ${FEATURED.length} 个题材的中位数划分，仅表示各题材在样本内的相对位置，不代表全平台份额。
         ${guess(blue.length
           ? `「内容少 · 播放高」这一侧更值得注意：在供给并不密集的位置上还能拿到更高的单条播放，通常意味着受众明确、竞争压力小，属于用更少的作品换更高回报的方向；反过来，「内容多 · 播放低」的一侧更像是在用数量维持存在感。`
           : `本次样本里没有落在「内容少 · 播放高」一侧的题材，说明这几类的供给与播放基本同步，尚未出现明显的空白地带。`)}`
      : shown.length === 1
        ? `当前仅选中 <b>${nameOf(shown[0].c)}</b> 一个题材，无法划分四个象限。该题材位于<b>${shown[0].n <= refN ? (shown[0].med >= refP ? '内容少 · 播放高' : '内容少 · 播放低') : (shown[0].med >= refP ? '内容多 · 播放高' : '内容多 · 播放低')}</b>区域，
           虚线为样本 ≥${MIN_SHOW} 条的 ${FEATURED.length} 个题材的中位水平。若需与其他题材对照，请将筛选项切换为「全部题材」。`
        : '当前筛选条件下题材样本不足，无法划分象限。';

    /* 一组题材一起读：先说偏科最明显的两个，再说综合位次。
       这里不能比"哪一维差距最大"——n 个题材的百分位集合是固定的等距台阶
       （n=8 时为 6/19/31/44/56/69/81/94），每一维的极差都一样，比出来的是噪声；
       有意义的是"谁在哪一维上做了什么"。 */
    const prof = stats.map((s, k) => {
      const v = ranks.map((r) => r[k]);
      const hi = v.indexOf(Math.max(...v)), lo = v.indexOf(Math.min(...v));
      return { c: s.c, v, hi, lo, span: v[hi] - v[lo], avg: v.reduce((a, b) => a + b, 0) / v.length };
    }).sort((a, b) => b.span - a.span);
    const desc = (p) => `<b>${nameOf(p.c)}</b> 最强的维度是 ${dims[p.hi]}（${Math.round(p.v[p.hi])} 分），
      最弱的是 ${dims[p.lo]}（${Math.round(p.v[p.lo])} 分）`;
    const byAvg = prof.slice().sort((a, b) => b.avg - a.avg);
    const place = (i, v) => 1 + ranks[i].filter((x) => x > v).length;
    /* 勾上的题材（可能是一个，也可能是几个），按勾选顺序取 */
    const picked = sel.map((c) => prof.find((x) => x.c === c)).filter(Boolean);
    const one = picked[0];
    let compassNote;
    if (!picked.length) {
      compassNote = prof.length >= 2
        ? `${stats.length} 个题材各有偏科：${desc(prof[0])}；${desc(prof[1])}。
           其余题材同样是一项强、一项弱，没有任何题材在六个维度上同时领先。
           综合六项百分位，位置最高的是 <b>${nameOf(byAvg[0].c)}</b>（平均 ${byAvg[0].avg.toFixed(0)} 分），
           最低的是 <b>${(() => {
             const lo = byAvg[byAvg.length - 1].avg;
             const names = byAvg.filter((x) => Math.abs(x.avg - lo) < 0.6).map((x) => nameOf(x.c));
             return names.join(' 与 ');
           })()}</b>（${byAvg[byAvg.length - 1].avg.toFixed(0)} 分）。
           百分位仅在入选的 ${stats.length} 个题材之间比较，基准池不参与排名。
           ${guess('这种偏科不是缺点，而是定位差异：播放强、互动弱的题材，观众多是看完即走，内容本身不激发讨论；合集率和 AI 占比高的题材，则更像在用产能换覆盖——一次做几十集，靠数量铺开，而不是靠单条打磨。')}`
        : '';
    } else if (picked.length === 1) {
      compassNote = `当前查看 <b>${nameOf(one.c)}</b>：六个维度中最强的是 <b>${dims[one.hi]}</b>
         （${Math.round(one.v[one.hi])} 分，在 ${stats.length} 个题材中排第 ${place(one.hi, one.v[one.hi])}），最弱的是 <b>${dims[one.lo]}</b>
         （${Math.round(one.v[one.lo])} 分，排第 ${place(one.lo, one.v[one.lo])}）；综合六项平均 <b>${one.avg.toFixed(0)}</b> 分，
         在 ${stats.length} 个题材中列第 <b>${byAvg.findIndex((x) => x.c === one.c) + 1}</b>。灰色线条为其余题材，用作参照。
         ${guess(one.hi === 4 || one.hi === 5
           ? `最强项落在「${dims[one.hi]}」而不是播放上，说明这一类目前主要靠产出规模和制作方式占位，单条内容的播放还没有跟上。`
           : `最强项落在「${dims[one.hi]}」上，说明这一类的优势更接近内容本身（受众盘子或观看完成度），而不是靠数量堆出来的。`)}`;
    } else {
      /* 多选时讲"这几条线之间差在哪一维"，比逐个复述每个题材的强弱项更好读 */
      const gaps = dims.map((d, i) => {
        const vs = picked.map((p) => p.v[i]);
        return {
          d, i,
          gap: Math.max(...vs) - Math.min(...vs),
          hi: picked[vs.indexOf(Math.max(...vs))],
          lo: picked[vs.indexOf(Math.min(...vs))],
        };
      }).sort((a, b) => b.gap - a.gap);
      const g0 = gaps[0];
      const pickAvg = picked.slice().sort((a, b) => b.avg - a.avg);
      compassNote = `已选 ${picked.length} 个题材：${picked.map((p) => `<b>${nameOf(p.c)}</b>`).join('、')}。
         所选题材之间差异最明显的是 <b>${g0.d}</b>——<b>${nameOf(g0.hi.c)}</b> 为 ${Math.round(g0.hi.v[g0.i])} 分，
         <b>${nameOf(g0.lo.c)}</b> 为 ${Math.round(g0.lo.v[g0.i])} 分，相差 <em>${Math.round(g0.gap)}</em> 分。
         综合六项平均，最高的是 <b>${nameOf(pickAvg[0].c)}</b>（${pickAvg[0].avg.toFixed(0)} 分），
         最低的是 <b>${nameOf(pickAvg[pickAvg.length - 1].c)}</b>（${pickAvg[pickAvg.length - 1].avg.toFixed(0)} 分）。
         未勾选的题材以灰色细线保留，作为高低参照。`;
    }
    const heatNote = bestCell && worstCell
      ? `　<br><b>上线时段</b>：样本不少于 100 条的格中，<b>${cellName(bestCell.i)}</b> 上线的作品中位播放最高
         （${fmt(bestCell.v)}次，${bestCell.n} 条），<b>${cellName(worstCell.i)}</b> 最低（${fmt(worstCell.v)}次，
         ${worstCell.n} 条）；夜间 7 格样本均不足 100 条，整体未参与比较。
         ${guess('同样是上午，不同日期的中位播放可以差出几倍——这更像那两天上传的内容本身不同（题材、是否 AI、是否合集都会混进来），而不是「某个时段发就更好」。时段可以作为排期参考，但不足以单独决定播放。')}`
      : '';
    $('#nt-cp2').innerHTML = compassNote + heatNote;
  }

  /* ------------------------------------------------------------ ③ 解剖室 */
  function renderAnatomy() {
    const rows = base();
    const plays = rows.map((r) => r.p);
    const g = gini(plays);
    const sortedDesc = plays.slice().sort((a, b) => b - a);
    const top1 = sum(sortedDesc.slice(0, Math.max(1, Math.round(sortedDesc.length / 100)))) / (sum(plays) || 1);
    CH.lorenz($('#c-lorenz'), lorenz(plays), g, top1 * 100);
    $('#n-lorenz').textContent = 'n ' + rows.length.toLocaleString();

    // 创作者帕累托
    const byUp = new Map();
    rows.forEach((r) => byUp.set(r.au, (byUp.get(r.au) || 0) + r.p));
    const arr = Array.from(byUp.values()).sort((a, b) => b - a);
    const total = sum(arr) || 1;
    const pts = [];
    let acc = 0;
    const step = Math.max(1, Math.floor(arr.length / 100));
    for (let i = 0; i < arr.length; i++) {
      acc += arr[i];
      if (i % step === 0 || i === arr.length - 1) {
        pts.push([+((i + 1) / arr.length * 100).toFixed(2), +(acc / total * 100).toFixed(2)]);
      }
    }
    CH.pareto($('#c-pareto'), pts);
    $('#n-pareto').textContent = byUp.size.toLocaleString() + ' 位创作者';

    const top20 = sum(arr.slice(0, Math.max(1, Math.round(arr.length * 0.2)))) / total;
    $('#nt-an1').innerHTML = `基尼系数为 <b>${g.toFixed(2)}</b>，前 1% 的作品获得 <b>${pct(top1)}</b> 的播放，
      头部 20% 的创作者（${Math.max(1, Math.round(arr.length * 0.2)).toLocaleString()} 位，共 ${arr.length.toLocaleString()} 位）贡献 <b>${pct(top20)}</b>。
      ${g > 0.8 ? '播放分布高度集中，平均值对判断单部作品缺乏参考意义，应以分位数衡量其位置。' : '集中度处于中等水平，长尾作品仍有一定空间。'}
      ${guess('创作者一侧的集中度同样很高，通常不只是内容质量的差异：头部账号已经形成稳定的更新节奏与粉丝回流，新发一条就自带初始播放；新入场者即便单条不差，也要先跨过冷启动这一步，这可能是播放向少数账号聚集的主要原因。')}`;

    CH.cloud($('#c-cloud'), D.words.map((w) => ({ name: w.w, value: w.n })), (w) => {
      S.word = w; renderAnatomy(); renderCraftNote(w);
    });
    CH.lift($('#c-lift'), D.lift, S.word);
    /* 词表是在导出时按全样本算好的，不随顶部题材筛选重算；
       n 必须写全样本，否则筛选到 96 条的小类时，标题会说"n 96 · 词表"而图上仍是 4,891 条的词频。 */
    $('#n-lift').textContent = 'n ' + R.length.toLocaleString() + ' · 全样本词表';

    const topLift = D.lift.slice().filter((d) => d.n >= 60).sort((a, b) => b.lift - a.lift).slice(0, 3);
    const lowLift = D.lift.slice().filter((d) => d.n >= 60).sort((a, b) => a.lift - b.lift).slice(0, 2);
    $('#nt-an2').innerHTML = topLift.length
      ? `在命中不少于 60 条的词中，与高播放关联最明显的是 ${topLift.map((d) => `<b>${d.w}</b>（${d.lift.toFixed(2)}×）`).join('、')}；
         关联最弱的是 ${lowLift.map((d) => `${d.w}（${d.lift.toFixed(2)}×）`).join('、')}。
         该结果为相关性而非因果，且部分词与特定题材高度绑定，需结合题材一并解读。
         ${guess(`高关联的这几个词（${topLift.map((d) => d.w).join('、')}）大多在承诺内容本身，或者点明受众；关联最弱的几个（${lowLift.map((d) => d.w).join('、')}）更像品类标签与生产环节的用词。一个可能的解释是：读者扫标题时先判断的是「这条讲什么、和我有没有关系」，把这些信息让位给工艺描述，等于少了一个让人点进来的理由。`)}`
      : '';

    // 互动结构（详情子集）
    const det = rows.filter((r) => r.ir !== null);
    const groups = [1, 0].map((ai) => {
      const sub = det.filter((r) => r.g === ai);
      const s = [sum(sub.map((r) => r.l)), sum(sub.map((r) => r.dm)), sum(sub.map((r) => r.cm)), sum(sub.map((r) => r.f))];
      const t = sum(s) || 1;
      return { name: ai ? 'AI 生成' : '手搓', n: sub.length, share: s.map((v) => v / t), raw: s };
    });
    CH.interaction($('#c-int'), groups);
    $('#n-int').textContent = 'n ' + det.length.toLocaleString() + ' · 播放>0';
    const likeGap = groups[0].share[0] / (groups[1].share[0] || 1);
    const favGap = groups[1].share[3] / (groups[0].share[3] || 1);
    const sizeGap = Math.max(groups[0].n, groups[1].n) / Math.max(1, Math.min(groups[0].n, groups[1].n));
    $('#int-read').innerHTML = `在 <strong>${det.length.toLocaleString()}</strong> 条播放量大于 0 的样本中，
      点赞占 AI 组互动的 <strong>${pct(groups[0].share[0])}</strong>，占手搓组 <strong>${pct(groups[1].share[0])}</strong>；
      收藏占比手搓组高出 <em>${((favGap - 1) * 100).toFixed(0)}%</em>。
      两组内容的互动结构存在差异，但样本量相差约 ${sizeGap.toFixed(1)} 倍（AI ${groups[0].n.toLocaleString()} 条 / 手搓 ${groups[1].n.toLocaleString()} 条），仅作方向性参考。
      ${guess('手搓内容的收藏占比更高，可能因为手工制作的剧情更连贯、值得回看或追更；AI 内容的点赞占比更高，则更像是一次性的即时消费——看完顺手点个赞，但没有存下来再看的需求。')}`;

    const f = S.craft;
    // 对标器同样只给剧情正片：样本太薄的类算出来的四分位区间没有参考意义
    const allTracks = byCat(R).filter((d) => isFeatured(d.c) || d.c === BASE_K);
    if (!f.cat || !allTracks.some((d) => d.c === f.cat)) {
      f.cat = (byCat(rows).find((d) => isFeatured(d.c)) || allTracks[0]).c;
    }
    $('#m-cat').innerHTML = allTracks
      .map((d) => `<option value="${d.c}" ${d.c === f.cat ? 'selected' : ''}>${nameOf(d.c)}（${d.n}）</option>`).join('');
    $('#m-dur').value = f.dur;
    $('#m-dur').style.setProperty('--p', ((f.dur - 1) / 119 * 100) + '%');
    $('#m-dur-v').textContent = f.dur + ' 分钟';
    $$('#m-form .chip').forEach((b) => {
      if ('s' in b.dataset) b.classList.toggle('on', +b.dataset.s === f.series);
      if ('ai' in b.dataset) b.classList.toggle('on', +b.dataset.ai === f.ai);
    });
    runCraft();
  }

  function renderCraftNote(w) {
    if (!w) return;
    const d = D.lift.find((x) => x.w === w);
    if (!d) return;
    $('#m-note').innerHTML = `「<strong>${w}</strong>」共在 ${d.n} 条标题中出现，这些作品的播放中位数为 <strong>${fmt(d.med)}</strong> 次，
      为全样本中位数的 <strong>${d.lift.toFixed(2)}×</strong>。
      ${d.lift >= 1.3 ? '该词常见于播放较高的作品，但其中包含题材因素。' : d.lift <= 0.5 ? '该词的关联播放低于整体，属于高频但无指示性的用词。' : '该词与整体水平接近，不具明显指示性。'}`;
  }

  function runCraft() {
    const f = S.craft;
    const cat = $('#m-cat').value || f.cat;
    f.cat = cat;
    const near = (r) => Math.abs(Math.log10(Math.max(1, r.d)) - Math.log10(Math.max(1, f.dur))) <= 0.22;
    let set = R.filter((r) => r.k === cat && near(r) && r.s === f.series && r.g === f.ai);
    let relaxed = '';
    if (set.length < 10) { set = R.filter((r) => r.k === cat && near(r) && r.g === f.ai); relaxed = '（同形态样本不足，已放宽至同题材）'; }
    if (set.length < 10) { set = R.filter((r) => r.k === cat && near(r)); relaxed = '（样本不足，已放宽至同题材、同长度）'; }
    const plays = set.map((r) => r.p);
    const med = median(plays);
    const p80 = quantile(plays, 0.8);
    const allMed = median(R.map((r) => r.p));
    $('#m-med').innerHTML = fmt(med) + '<small>次 · 播放中位</small>';
    $('#m-lines').innerHTML = [
      ['同类作品', set.length + ' 条'],
      ['多数作品区间', fmt(quantile(plays, 0.25)) + ' – ' + fmt(quantile(plays, 0.75))],
      ['同类中前 20% ≥', fmt(p80) + ' 次'],
      ['相对全样本中位', (med / allMed).toFixed(2) + '×'],
    ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    $('#m-note').innerHTML = set.length
      ? `该区间为 <strong>${nameOf(cat)}</strong> 中${f.series ? '合集' : '单集'}、约 ${f.dur} 分钟、${f.ai ? 'AI 生成' : '手搓'}的 ${set.length} 部同类作品${relaxed}。
         平台不预测播放，仅呈现同类作品的真实分布。`
      : '该区间样本不足 10 条，无法给出可信的分布区间，请调整题材或时长后重试。';
  }

  /* ------------------------------------------------------------ ④ 内容地图 */
  function renderAtlas() {
    const rows = base();
    const pts = rows.map((r, i) => ({ ...r, idx: i }));
    /* 聚类名由数据生成，早期写的是「真人」，与全站的「手搓」不一致，这里统一 */
    const cls = D.clusters.map((c) => ({
      ...c,
      n: rows.filter((r) => r.cl === c.id).length,
      name: c.name.replace(/^真人/, '手搓').replace('AI·单集·低播放·小剧场', 'AI·小剧场·低播放'),
    }));
    CH.pca($('#c-pca'), pts, cls, (d) => {
      const p = d.bvid ? pts.find((x) => x.b === d.bvid) : null;
      if (!p) return;
      S.point = p;
      $('#pt-detail').classList.remove('empty');
      $('#pt-detail').innerHTML = `<h4>${p.t}</h4>
        <div class="meta-line">
          <span>${p.au}</span><span>${nameOf(p.k)}</span>
          <span><b>${fmt(p.p)}</b> 播放</span>
          <span><b>${p.d}</b> 分钟</span>
          <span>${p.g ? 'AI 生成' : '手搓'} · ${p.s ? '合集' : '单集'}</span>
          <span>${p.m}</span>
        </div>`;
    });
    $('#cl-list').innerHTML = cls.map((c) => `
      <div style="display:flex;justify-content:space-between;gap:10px;font-size:11.5px;color:var(--text-3)">
        <span><i style="display:inline-block;width:6px;height:6px;border-radius:50%;margin-right:7px;background:${['#3a6ea5', '#c08552', '#2aa79b', '#d2698a'][c.id % 4]}"></i>${c.name}</span>
        <b style="font-family:var(--num);color:var(--text-2);font-weight:500">${c.n.toLocaleString()}</b>
      </div>`).join('');

    /* 簇画像热图已删除：六项维度与模块二「题材六维雷达」五项同源（播放/互动/合集/AI/时长），
       再放一张六维热图属于同指标二次呈现；簇的形态差异由簇名（AI·单集·高播放等）与左侧列表交代。 */
    CH.graph($('#c-graph'), D.graph);
    $('#n-graph').textContent = D.graph.nodes.length + ' 个标签 · ' + D.graph.links.length + ' 条共现';
  }

  /* ------------------------------------------------------------ ⑤ 问数 */
  const PRESETS = [
    '哪个题材的播放量最高？',
    '总裁豪门这类表现怎么样？',
    'AI 短剧和手搓短剧，哪个播放更高？',
    '3 到 10 分钟的内容表现怎么样？',
    '多少播放量算热门？',
    '播放量有多集中？',
    '「总裁」这个词常见于高播放标题吗？',
    '合集和单集哪个播放更高？',
  ];

  /* 问句里出现的题材名：先匹配完整题材名，再退化到题材词（"总裁"→剧集·总裁豪门） */
  function catsIn(text) {
    const names = TRACKS.map((t) => t.k);
    const full = names.filter((c) => text.includes(c));
    if (full.length) return full;
    const alias = { '总裁': '剧集·总裁豪门', '豪门': '剧集·总裁豪门', '甜宠': '剧集·甜宠恋爱',
      '恋爱': '剧集·甜宠恋爱', '复仇': '剧集·复仇逆袭', '逆袭': '剧集·复仇逆袭',
      '古装': '剧集·古装玄幻', '穿越': '剧集·古装玄幻', '玄幻': '剧集·古装玄幻',
      '悬疑': '剧集·悬疑惊悚', '恐怖': '剧集·悬疑惊悚', '校园': '剧集·校园青春',
      '家庭': '剧集·家庭伦理', '搞笑': '剧集·搞笑沙雕', '职场': '剧集·都市职场',
      '都市': '剧集·都市职场', '科幻': '剧集·科幻末世',
      '游戏': '剧集·游戏互动', '电竞': '剧集·游戏互动',
      '海外': '剧集·海外译制', '译制': '剧集·海外译制', '韩剧': '剧集·海外译制' };
    /* 一个题材可能有多个别名同时命中（「古装玄幻」既含「古装」又含「玄幻」），
       必须去重，否则多题材比较里会出现同一个题材的两条一模一样的记录。 */
    return Array.from(new Set(
      Object.keys(alias).filter((w) => text.includes(w)).map((w) => alias[w])
    ));
  }

  function answer(q) {
    const t = q.trim();
    const rows = R;
    const allMed = median(rows.map((r) => r.p));
    const cats = catsIn(t);
    const num = (t.match(/(\d+)\s*(分钟|min)/) || [])[1];

    // 1 词
    const w = D.lift.find((d) => t.includes(d.w) && d.w.length >= 2);
    if (w && /词|标题|有用|带量|效果/.test(t)) {
      return {
        intent: 'word_lift',
        params: { metric: 'play_median_lift', word: w.w, baseline: 'play_median' },
        text: `「<b>${w.w}</b>」出现在 <b>${w.n}</b> 条标题中，这些作品的播放中位数为 <b>${fmt(w.med)}</b> 次，
          为全样本中位数（${fmt(allMed)}次）的 <em>${w.lift.toFixed(2)}×</em>。
          ${w.lift >= 1.3 ? '该词与较高播放相关，但其中包含题材因素，仅作相关性解读。' : '该词与整体播放水平接近，不具明显指示性。'}`,
        chart: { type: 'bar', rows: [{ c: w.w, n: w.n, med: w.med, total: rows.length }], single: true },
      };
    }

    // 2 时长
    /* "一般多长"问的是整体水平，不是"8 分钟那一档怎么样"。
       之前一律套 8±25% 的区间，等于把"合集一般多长"答成"6–10 分钟的合集有 23 条"，
       而合集中位其实是 126 分钟——答非所问。 */
    if (/时长|几分钟|多长/.test(t) && !num && /一般|平均|通常|大多|普遍/.test(t)) {
      const wantSeries = /合集|整部/.test(t);
      const pool = rows.filter((r) => (wantSeries ? r.s : !r.s));
      const ds = pool.map((r) => r.d).sort((a, b) => a - b);
      const q1 = quantile(ds, 0.25), q2 = median(ds), q3 = quantile(ds, 0.75);
      return {
        intent: 'duration_median',
        params: { form: wantSeries ? 'series' : 'single', metric: 'duration_median' },
        text: `${wantSeries ? '合集' : '单集'}的时长中位数为 <b>${q2.toFixed(1)} 分钟</b>（${pool.length.toLocaleString()} 条），
          中间 50% 落在 <b>${q1.toFixed(1)}–${q3.toFixed(1)} 分钟</b>。
          ${wantSeries
            ? '合集一条对应整部剧，时长跨度远大于单集，播放量也不宜与单集直接比较。'
            : '单集时长集中在几分钟，正是它能在通勤、排队这类碎片时间里被看完的原因。'}`,
      };
    }
    if (num || /时长|几分钟|多长/.test(t)) {
      const d = num ? +num : 8;
      /* 与「02 单集时长」同口径：默认只看单集。合集一条对应整部剧（中位 126 分钟），
         混进来会把 6–10 分钟档塞进大量长视频，答案与页面上的箱线图对不上。 */
      const wantSeries = /合集|整部/.test(t);
      const pool = rows.filter((r) => (wantSeries ? r.s : !r.s));
      /* "3 到 10 分钟"是一个区间，不是"10 分钟±25%"：只抓最后一个数字会把 3–10
         答成 8–13，区间整个错位。 */
      const rg = t.match(/(\d+)\s*(?:到|至|~|-|—)\s*(\d+)\s*(?:分钟|min)/);
      const lo = rg ? Math.min(+rg[1], +rg[2]) : Math.max(0, d * 0.75);
      const hi = rg ? Math.max(+rg[1], +rg[2]) : d * 1.25;
      const near = pool.filter((r) => r.d >= lo && r.d <= hi);
      const med = median(near.map((r) => r.p));
      return {
        intent: 'duration_band',
        params: rg
          ? { duration_range: [lo, hi], form: wantSeries ? 'series' : 'single', metric: 'play_median' }
          : { duration_min: d, tolerance: 0.25, form: wantSeries ? 'series' : 'single', metric: 'play_median' },
        text: `${wantSeries ? '合集' : '单集'}中时长在 <b>${lo.toFixed(0)}–${hi.toFixed(0)}</b> 分钟的作品共 <b>${near.length.toLocaleString()}</b> 条，
          播放中位数为 <b>${fmt(med)}</b> 次，为全样本中位数的 <em>${(med / allMed).toFixed(2)}×</em>。
          ${med > allMed ? '该区间高于整体水平。' : '该区间低于整体水平，说明这一时长段的作品更难被推起来。'}`,
        chart: { type: 'hist', rows: near },
      };
    }

    // 2.5 AI 占比：问"占多少/比例"不是在问"哪个播放更高"，两者分开答
    if (/ai|生成/i.test(t) && /占|比例|份额/.test(t) && !cats.length && !/月|趋势|变化|渗透/.test(t)) {
      const aiN = rows.filter((r) => r.g).length;
      return {
        intent: 'ai_share',
        params: { dimension: 'content_group', metric: 'share', baseline: 'sample' },
        text: `样本中 AI 生成内容 <b>${aiN.toLocaleString()}</b> 条，占 <b>${pct(aiN / rows.length)}</b>；
          手搓内容 <b>${(rows.length - aiN).toLocaleString()}</b> 条，占 <b>${pct(1 - aiN / rows.length)}</b>。
          这是样本内的构成比例，受分层采集方式影响，不能直接当作全平台的份额。
          ${guess('这一比例远高于一般对 AI 内容的直觉，可能因为短剧正是 AI 视频工具最早跑通量产的品类之一：单集时长短、角色与场景重复度高、对白驱动，恰好是生成模型擅长且成本最低的形态。')}`,
      };
    }

    // 3 AI 与手搓
    if (/ai|生成|手搓|真人/i.test(t) && !cats.length && !/月|趋势|变化|渗透/.test(t)) {
      const a = median(rows.filter((r) => r.g).map((r) => r.p));
      const h = median(rows.filter((r) => !r.g).map((r) => r.p));
      return {
        intent: 'group_compare',
        params: { dimension: 'content_group', groups: ['AI 生成', '手搓'], metric: 'play_median' },
        text: `AI 生成内容的播放中位数为 <b>${fmt(a)}</b> 次，手搓内容为 <b>${fmt(h)}</b> 次，
          后者为前者的 <em>${(h / a).toFixed(1)} 倍</em>。
          两组内容的题材构成不同，该差异不宜直接理解为质量高低。
          ${guess('手搓内容更多集中在播放中位数偏高的题材，这可能是倍数差的主要来源；制作方式本身是否带来更高播放，仅凭这组数据无法分离。')}`,
        chart: { type: 'group', rows },
      };
    }

    // 4 题材
    /* 题材名只是**筛选条件**，不是意图本身。
       但下面这个分支一旦命中就 return，会静默吞掉句子里其余的诉求：
       「甜宠类和总裁豪门哪个播放高」只答后者，「古装玄幻哪个月最火」只答静态中位数，
       「悬疑类的标题都用了什么词」只答中位数——用户完全察觉不到自己的问题被丢掉了一半。
       所以进题材分支前先看有没有别的意图词，有就让位（多题材比较无法用单题材口径回答，
       直接说明）；都没有才按题材整体作答。 */
    const WANT = {
      month: /月|趋势|变化|渗透/,
      series: /合集|单集/,
      ai: /ai|生成|手搓/i,
      word: /词|标题|带量/,
      slot: /几点|什么时候|发布时段|周几/,
    };
    /* 「合集和单集哪个播放更高」这类本来就没有题材名，走不到这里；
       这里只处理「题材名 + 其他诉求」的组合。 */
    const otherWants = cats.length ? Object.keys(WANT).filter((k) => WANT[k].test(t)) : [];

    if (cats.length) {
      const c = cats[0];
      const sub = rows.filter((r) => r.k === c);
      const med = median(sub.map((r) => r.p));
      const ranking = byCat(rows).filter((d) => isFeatured(d.c));
      const idx = ranking.findIndex((d) => d.c === c);

      /* 多题材比较：两个以上题材同时出现且问「哪个」，单题材口径答不了 */
      if (cats.length >= 2 && /哪个|比较|对比|还是|vs/i.test(t)) {
        const cmp = cats.slice(0, 3).map((k) => {
          const s = rows.filter((r) => r.k === k);
          return { c: k, n: s.length, med: median(s.map((r) => r.p)) };
        }).sort((a, b) => b.med - a.med);
        return {
          intent: 'track_stat',
          params: { tracks: cmp.map((d) => d.c), metric: 'play_median', compare: true },
          text: `按播放中位数比较：${cmp.map((d) => `<b>${nameOf(d.c)}</b>（${fmt(d.med)} 次，${d.n} 条）`).join('、')}。
            最高的是 <b>${nameOf(cmp[0].c)}</b>，为最低者 <b>${nameOf(cmp[cmp.length - 1].c)}</b> 的
            <em>${(cmp[0].med / (cmp[cmp.length - 1].med || 1)).toFixed(2)} 倍</em>。
            这是样本内的中位数对比，两组条数不同，中位数受各自题材构成影响，不代表内容质量差异。`,
          chart: { type: 'cat', items: cmp.map((d) => ({ c: d.c, n: d.n, med: d.med, total: rows.length, val: d.med, lab: fmt(d.med) + ' 次' })) },
        };
      }

      /* 题材 + 其他明确诉求：交给对应分支，用该题材的样本池回答，
         不再假装「这个题材的整体表现」就是答案。 */
      if (otherWants.length) {
        const only = sub;   // 收窄后的数据池
        if (otherWants.includes('month')) {
          const mr = monthRows(only);
          if (mr.length >= 2) {
            const f0 = mr[0], l0 = mr[mr.length - 1];
            const peak = mr.slice().sort((a, b) => b.med - a.med)[0];
            /* 同时问了 AI 占比就一并给出，别又吞掉一个诉求 */
            const aiNote = otherWants.includes('ai')
              ? (() => {
                  const aiN = only.filter((r) => r.g).length;
                  return `同期 AI 生成内容占该题材 <b>${pct(aiN / only.length)}</b>（${aiN} / ${only.length} 条），
                    首月 ${pct(f0.ai)} 末月 ${pct(l0.ai)}。`;
                })()
              : '';
            return {
              intent: 'monthly_trend',
              params: { track: c, dataset: 'monthly_panel', metric: 'play_median', scope: 'single_track' },
              text: `<b>${nameOf(c)}</b> 的月度走势：${f0.m} 至 ${l0.m}，播放中位数由 <b>${fmt(f0.med)}</b> 变为 <b>${fmt(l0.med)}</b>，
                其中 <b>${peak.m}</b> 最高（<b>${fmt(peak.med)}</b> 次，${peak.n} 条）。
                ${aiNote}
                ${l0.med >= f0.med ? '首末相比未下降。' : '首末相比有所回落。'}
                这是该题材在样本内按月分层的结果，每月采集配额相近，反映样本结构而非全平台供给。`,
              chart: { type: 'month', rows: only },
            };
          }
        }
        if (otherWants.includes('ai')) {
          const aiN = only.filter((r) => r.g).length;
          return {
            intent: 'ai_share',
            params: { track: c, dimension: 'content_group', metric: 'share', scope: 'single_track' },
            text: `<b>${nameOf(c)}</b> 中 AI 生成内容 <b>${aiN.toLocaleString()}</b> 条，占该题材的 <b>${pct(aiN / only.length)}</b>；
              手搓 <b>${(only.length - aiN).toLocaleString()}</b> 条。
              与全样本 AI 占比 ${pct(rows.filter((r) => r.g).length / rows.length)} 相比，
              ${aiN / only.length > rows.filter((r) => r.g).length / rows.length ? '该题材的 AI 浓度更高' : '该题材的 AI 浓度更低'}。`,
          };
        }
        if (otherWants.includes('series')) {
          const sMed = median(only.filter((r) => r.s).map((r) => r.p));
          const oMed = median(only.filter((r) => !r.s).map((r) => r.p));
          return {
            intent: 'series_compare',
            params: { track: c, dimension: 'is_series', metric: 'play_median', scope: 'single_track' },
            text: `<b>${nameOf(c)}</b> 中，合集播放中位数 <b>${fmt(sMed)}</b> 次（${only.filter((r) => r.s).length} 条），
              单集 <b>${fmt(oMed)}</b> 次（${only.filter((r) => !r.s).length} 条），单集为合集的 <em>${(oMed / (sMed || 1)).toFixed(1)} 倍</em>。
              合集一条对应整部剧，时长跨度更大，两者不宜直接比较。`,
            chart: { type: 'series', rows: only },
          };
        }
        if (otherWants.includes('word')) {
          /* 标题用词是全局统计，没有按题材切的现成口径，直接说清楚，不硬凑数字 */
          return {
            intent: 'word_lift',
            params: { track: c, metric: 'play_median_lift', scope: 'unsupported' },
            text: `标题用词目前只做了<b>全样本</b>口径，没有按题材分组的词频对照，所以无法直接回答「${nameOf(c)} 的标题常用什么词」。
              可以换个问法：直接问某个词（如「<b>「总裁」这个词有用吗</b>」），或到「热门规律」页看全站词云。
              作为参考，<b>${nameOf(c)}</b> 共 ${sub.length} 条，播放中位数 ${fmt(med)} 次。`,
          };
        }
        if (otherWants.includes('slot')) {
          return {
            intent: 'release_slot',
            params: { track: c, metric: 'play_median', scope: 'unsupported' },
            text: `发布时段目前是<b>全样本</b>统计，没有按题材拆分（单个题材按月分层后每个时段只有几条，中位数由个位数样本决定，不可用）。
              可以到「热门规律」页看全站发布时段热力图。
              作为参考，<b>${nameOf(c)}</b> 共 ${sub.length} 条，播放中位数 ${fmt(med)} 次。`,
          };
        }
      }

      /* 小类（不足 MIN_SHOW 条）不在对比池里：不硬凑排名，只给绝对数字，
         并说明它未参与排名——否则会冒出"排第 0"这种自相矛盾的话。 */
      if (idx < 0) {
        const aiShare = sub.length ? pct(sub.filter((r) => r.g).length / sub.length) : '—';
        const seriesShare = sub.length ? pct(sub.filter((r) => r.s).length / sub.length) : '—';
        return {
          intent: 'track_stat',
          params: { track: c, metric: 'play_median', baseline: 'all_tracks' },
          text: `<b>${nameOf(c)}</b> 共 <b>${sub.length}</b> 条，样本不足 ${MIN_SHOW} 条，未参与 ${FEATURED.length} 个题材的对比与排名。
            播放中位数为 <b>${fmt(med)}</b> 次，全样本中位数为 <b>${fmt(allMed)}</b> 次，比值为 <em>${(med / allMed).toFixed(2)}×</em>。
            该题材中 AI 生成内容占 ${aiShare}，合集占 ${seriesShare}。样本量小，上述数字波动大，仅作参考。`,
          chart: { type: 'cat', cat: c },
        };
      }
      const rank = idx + 1;
      return {
        intent: 'track_stat',
        params: { track: c, metric: 'play_median', baseline: 'all_tracks' },
        text: `<b>${nameOf(c)}</b> 共 <b>${sub.length}</b> 条，作品数量在 ${FEATURED.length} 个题材中排第 ${rank}；
          播放中位数为 <b>${fmt(med)}</b> 次，全样本中位数为 <b>${fmt(allMed)}</b> 次，比值为 <em>${(med / allMed).toFixed(2)}×</em>。
          该题材中 AI 生成内容占 ${pct(sub.filter((r) => r.g).length / sub.length)}，合集占 ${pct(sub.filter((r) => r.s).length / sub.length)}。`,
        chart: { type: 'cat', cat: c },
      };
    }

    // 4.5 题材排行（问法里没有具体题材名，但问的是题材选择）
    /* 「武打题材表现如何」里的「题材」二字会让下面的排行分支抢先命中，
       结果答成全部题材排行，对「武打」只字不提，用户还以为系统真答了。
       先抽一下「X 题材/类型/类」里的 X，不是已收录题材就明确说明，不装作听懂了。 */
    if (/题材|类型|类/.test(t) && !/赛道|哪一类|哪类|什么类型|哪些题材/.test(t)) {
      const m = t.match(/([\u4e00-\u9fa5]{2,6})\s*(?:这个|这类|这种)?\s*(?:题材|类型|赛道)/);
      const word = m ? m[1] : '';
      /* 去掉「什么」「哪个」「哪些」这类疑问前缀，留下的才是疑似题材名 */
      const cand = word.replace(/^(什么|哪个|哪些|那|这|哪个|怎么样)/, '');
      const known = cand && (TRACKS.some((x) => x.k.includes(cand)) || cats.length);
      if (cand && !known && cand.length >= 2) {
        return {
          intent: 'fallback',
          params: { intent: null, action: 'clarify', unknown_track: cand },
          text: `暂时没有「<b>${cand}</b>」这个题材。当前收录的题材有：${FEATURED.map((d) => `<b>${nameOf(d.k)}</b>`).join('、')}。
            可以问「<b>总裁豪门表现怎么样</b>」这类具体题材，或问「<b>哪个题材最容易起量</b>」看整体排行。`,
        };
      }
    }

    if (/赛道|哪一类|做什么|类型|题材/.test(t)) {
      // 只在主要题材里排名：96 条的小类中位波动太大，排第一也不代表可参考
      const ranking = byCat(rows).filter((d) => isFeatured(d.c));
      const best = ranking.slice().sort((a, b) => b.med - a.med);
      return {
        intent: 'track_ranking',
        params: { dimension: 'track', metric: 'play_median', top_k: TOP_K, order: 'desc' },
        text: `按播放中位数排序，前三为 ${best.slice(0, 3).map((d) => `<b>${nameOf(d.c)}</b>（${fmt(d.med)}次，${d.n} 条）`).join('、')}；
          最低的是 <b>${nameOf(best[best.length - 1].c)}</b>（${fmt(best[best.length - 1].med)}次）。
          排名范围为样本 ≥${MIN_SHOW} 条的 ${FEATURED.length} 个题材，其余 ${SIDE_TRACKS.length} 个题材（均不足 ${MIN_SHOW} 条）未参与排序。
          播放中位数高不代表内容质量更好，各题材的相对位置可参见「题材分布」页。`,
        /* 图也按播放中位排、条长也是中位，跟上面那句话用的是同一组数 */
        chart: {
          type: 'cat',
          items: best.map((d) => ({
            c: d.c, n: d.n, med: d.med, total: DRAMA_N,
            val: d.med, lab: fmt(d.med) + ' 次',
          })),
        },
      };
    }

    // 5 爆款标准
    if (/爆款|热门|多少播放|算火|门槛/.test(t)) {
      const thr = D.model.hotThr;
      const over = rows.filter((r) => r.p >= thr).length;
      return {
        intent: 'hot_threshold',
        params: { metric: 'play_p90_training', quantile: 0.9 },
        text: `以训练期（2026 年 1–9 月、按月分层样本）播放量的第 90 百分位 <b>${thr.toLocaleString()}</b> 次作为「热门」标准，
          全样本中有 <b>${over}</b> 条（${pct(over / rows.length)}）达到该水平。
          该阈值为样本内的相对标准，不代表行业标准。`,
        chart: { type: 'hot', rows, thr },
      };
    }

    // 6 集中度
    if (/集中|头部|二八|基尼|垄断/.test(t)) {
      const plays = rows.map((r) => r.p).sort((a, b) => b - a);
      const g = gini(plays);
      const top1 = sum(plays.slice(0, Math.max(1, Math.round(plays.length / 100)))) / (sum(plays) || 1);
      const top10 = sum(plays.slice(0, Math.max(1, Math.round(plays.length / 10)))) / (sum(plays) || 1);
      return {
        intent: 'concentration',
        params: { metric: 'gini', shares: [0.01, 0.1] },
        text: `播放量的基尼系数为 <b>${g.toFixed(2)}</b>：前 1% 的作品获得 <b>${pct(top1)}</b> 的播放，前 10% 获得 <b>${pct(top10)}</b>。
          播放分布高度集中，平均值不具代表性，宜以分位数描述单部作品的位置。
          ${guess('这种集中通常与推荐机制互为因果：互动好的作品先拿到一轮曝光，曝光带来更多互动，下一轮又倾向它，头部因此不断累积优势；长尾作品未必更差，只是没拿到同等展示机会。')}`,
        chart: { type: 'lorenz', rows },
      };
    }

    // 7 发布时段
    if (/什么时候|几点|周几|发布|时间/.test(t) && !/月|趋势/.test(t)) {
      const cells = [];
      for (const w of [1, 2, 3, 4, 5, 6, 0]) for (let h = 0; h < 24; h++) {
        const v = rows.filter((r) => r.w === w && r.h === h).map((r) => r.p);
        if (v.length >= 8) cells.push({ w, h, med: median(v), n: v.length });
      }
      cells.sort((a, b) => b.med - a.med);
      const best = cells[0] || { w: 5, h: 15, med: 0, n: 0 };
      return {
        intent: 'release_slot',
        params: { weekday: best.w, hour: best.h, min_sample: 8, metric: 'play_median' },
        text: `在样本量不少于 8 条的时段中，<b>${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][best.w]} ${String(best.h).padStart(2, '0')}:00</b> 的播放中位数最高，
          为 <b>${fmt(best.med)}</b> 次（${best.n} 条）。各时段之间的差异有限，该结果更适合作为内容发布规律的参考。`,
        chart: { type: 'heat', rows },
      };
    }

    // 8 合集
    if (/合集|单集|系列/.test(t)) {
      const a = median(rows.filter((r) => r.s).map((r) => r.p));
      const b = median(rows.filter((r) => !r.s).map((r) => r.p));
      return {
        intent: 'series_compare',
        params: { dimension: 'is_series', metric: 'play_median' },
        text: `合集作品的播放中位数为 <b>${fmt(a)}</b> 次，单集为 <b>${fmt(b)}</b> 次，单集为合集的 <em>${(b / a).toFixed(1)} 倍</em>。
          合集单条时长普遍更长，两者不宜直接比较。
          ${guess('合集的低播放更可能来自统计口径：一条合集对应整部剧，观众分散在各集，播放被摊到一条记录上；若按整部剧合计，两者的差距会小得多。')}`,
        chart: { type: 'series', rows },
      };
    }

    // 9 月度趋势
    if (/月|趋势|变化|渗透/.test(t)) {
      const mr = monthRows(rows);
      const first = mr[0], last = mr[mr.length - 1];
      return {
        intent: 'monthly_trend',
        params: { dataset: 'monthly_panel', metric: ['count', 'play_median', 'ai_share'], partial_month: false },
        /* 与首页同一口径：±5% 以内视作持平，否则 561 → 575 这种 2.5% 的波动会被说成"增至" */
        text: `${first.m} 至 ${last.m}，月度样本中的作品量${(last.n - first.n) / (first.n || 1) > 0.05
            ? '由 <b>' + first.n + '</b> 条增至 <b>' + last.n + '</b> 条'
            : (last.n - first.n) / (first.n || 1) < -0.05
              ? '由 <b>' + first.n + '</b> 条降至 <b>' + last.n + '</b> 条'
              : '基本持平（' + first.n + ' 条 → ' + last.n + ' 条）'}，
          播放中位数由 <b>${fmt(first.med)}</b> 变为 <b>${fmt(last.med)}</b>；同期 AI 生成内容占比由
          <b>${pct(first.ai)}</b> ${last.ai > first.ai ? '升至' : last.ai < first.ai ? '降至' : '持平于'} <b>${pct(last.ai)}</b>。
          ${last.med >= first.med ? '样本内的作品量与单条播放同向变化。' : '作品数量变化的同时，单条播放并未同步上升。'}
          每月采集配额相近，该序列反映样本结构，不是全平台供给量。
          ${guess(last.ai > first.ai
            ? 'AI 占比的抬升，可能与生成工具单价下降、批量生产流程成熟有关；也可能只是检索排序偏向近期 AI 内容，两种解释都无法用这组数据区分。'
            : 'AI 占比回落，可能是平台对 AI 内容的分发做了限制，也可能是观众对模板化内容产生疲劳、手工制作重新拿到流量。')}`,
        chart: { type: 'month', rows },
      };
    }

    return {
      intent: 'fallback',
      params: { intent: null, action: 'clarify' },
      text: `暂未识别该问题。<br>可尝试以下问法：<b>「AI 生成和手搓哪个播放更高」</b>、<b>「3 到 10 分钟的内容表现怎么样」</b>、
        <b>「多少播放量算热门」</b>、<b>「播放量有多集中」</b>、<b>「什么时候发布的作品播放较高」</b>。`,
    };
  }

  function pushMsg(who, html, chartSpec) {
    const log = $('#chat-log');
    const wrap = document.createElement('div');
    wrap.className = 'msg ' + (who === 'me' ? 'me' : '');
    /* 用户消息是原始输入，必须转义后再进 innerHTML；
       bot 消息是模板内生成的 HTML（RAG 分支已自行 esc），保持原样。 */
    const body = who === 'me' ? esc(html) : html;
    wrap.innerHTML = `<div class="avatar">${who === 'me' ? 'YOU' : 'GL'}</div>
      <div class="bubble">${body}${chartSpec ? '<div class="mini"></div>' : ''}</div>`;
    log.appendChild(wrap);
    log.scrollTop = log.scrollHeight;
    if (chartSpec) {
      const el = $('.mini', wrap);
      drawMini(el, chartSpec);
    }
    return wrap;
  }

  function drawMini(el, spec) {
    /* 题材类意图（track_stat / track_ranking）只给 type，不带 rows——
       这里回退到全量，否则 byCat 拿到空数组，图就是一片空白 */
    const needRows = spec.rows && spec.rows.length;
    const rows = needRows ? spec.rows
      : (spec.type === 'cat' || spec.type === 'bar' ? R : []);
    if (spec.type === 'lorenz') {
      CH.lorenz(el, lorenz(rows.map((r) => r.p)), gini(rows.map((r) => r.p)),
        sum(rows.map((r) => r.p).sort((a, b) => b - a).slice(0, Math.max(1, Math.round(rows.length / 100)))) / (sum(rows.map((r) => r.p)) || 1) * 100);
    } else if (spec.type === 'heat') {
      const weeks = [1, 2, 3, 4, 5, 6, 0], hours = Array.from({ length: 24 }, (_, i) => i);
      const cells = [];
      weeks.forEach((w) => hours.forEach((h) => {
        const v = rows.filter((r) => r.w === w && r.h === h).map((r) => r.p);
        cells.push({ v: v.length >= 6 ? median(v) : 0, n: v.length });
      }));
      CH.heat(el, weeks, hours, cells, Math.max(...cells.map((c) => c.v)));
    } else if (spec.type === 'month') {
      CH.monthTrend(el, monthRows(rows));
    } else if (spec.type === 'group') {
      const g = [1, 0].map((ai) => {
        const s = rows.filter((r) => r.g === ai).map((r) => r.p);
        return { c: ai ? 'AI 生成' : '手搓', n: s.length, med: median(s), total: rows.length };
      });
      CH.catBar(el, g);
    } else if (spec.type === 'series') {
      const g = [1, 0].map((s) => {
        const v = rows.filter((r) => r.s === s).map((r) => r.p);
        return { c: s ? '合集' : '单集', n: v.length, med: median(v), total: rows.length };
      });
      CH.catBar(el, g);
    } else if (spec.type === 'hot') {
      const bins = [];
      for (let k = 0; k <= 7; k++) {
        bins.push({
          n: rows.filter((r) => Math.floor(Math.log10(Math.max(1, r.p))) === k).length,
          label: k === 0 ? '0–9' : Math.pow(10, k) >= 1e4 ? (Math.pow(10, k) / 1e4) + ' 万+' : Math.pow(10, k) + '+',
          hi: Math.pow(10, k + 1),
        });
      }
      CH.hist(el, bins, spec.thr);
    } else if (spec.type === 'bar') {
      /* 词效果：按播放中位画两条（带该词 vs 全站基准）。
         原来的写法规格是 bar，但 drawMini 没有这个分支，会静默退化成空图 */
      const r0 = rows[0] || {};
      const allMed = median(R.map((r) => r.p));
      const tot = r0.total || R.length;
      CH.catBar(el, [
        { c: `带「${r0.c || '—'}」`, n: r0.n || 0, med: r0.med || 0, total: tot,
          val: r0.med || 0, lab: fmt(r0.med || 0) + ' 次', tone: '#c08552' },
        { c: '全站基准', n: tot, med: allMed, total: tot,
          val: allMed, lab: fmt(allMed) + ' 次', tone: '#c3c9d0' },
      ]);
    } else if (spec.type === 'cat') {
      /* 指定了条目就直接画，不再回退到全量——
         否则「哪个题材最容易起量」的答案里排第一是总裁豪门，图里排第一却是制作教程。 */
      if (spec.items && spec.items.length) {
        CH.catBar(el, spec.items.map((d) => Object.assign({ tone: toneOf(d.c) }, d)));
        return;
      }
      /* 问的是某个题材时，即便它不在前 8 也要出现在图里，否则答非所问 */
      let arr = byCat(rows);
      if (spec.cat && !arr.slice(0, 8).some((d) => d.c === spec.cat)) {
        const hit = arr.find((d) => d.c === spec.cat);
        if (hit) arr = arr.slice(0, 7).concat([hit]);
      }
      CH.catBar(el, arr.slice(0, 8).map((d) => Object.assign({ tone: toneOf(d.c) }, d)));
    } else {
      CH.catBar(el, byCat(rows).slice(0, 8).map((d) => Object.assign({ tone: toneOf(d.c) }, d)));
    }
  }

  /* ------------------------------------------------------------ 模型翻译层
     模型只做一件事：把没认出来的问法翻成 12 个意图之一 + 槽位。
     槽位到手后仍落到系统既有的标准问法上，复用同一套计算与文案——
     这样"数字从哪来"始终只有一个答案：本地记录。
     模型挂了、超时了、额度没了，全部返回 null，退回本地规则，页面不会崩。 */

  const CANON = {
    track_stat: (s) => (s.track ? `${s.track}的播放中位数是多少` : null),
    track_ranking: () => '哪个题材的播放中位数最高',
    duration_band: (s) => (s.lo != null && s.hi != null
      ? `${Math.min(s.lo, s.hi)} 到 ${Math.max(s.lo, s.hi)} 分钟的内容表现怎么样` : null),
    duration_median: (s) => (s.form === 'series' ? '合集一般多长' : '单集一般多长'),
    ai_share: () => 'AI 生成的内容占多少比例',
    group_compare: () => 'AI 生成和手搓哪个播放更高',
    hot_threshold: () => '多少播放量算热门',
    concentration: () => '播放量有多集中',
    release_slot: () => '什么时候发布的作品播放较高',
    series_compare: () => '合集和单集哪个播放更高',
    word_lift: (s) => (s.word ? `「${s.word}」这个词有用吗` : null),
    monthly_trend: () => '作品数量和播放的月度趋势',
  };

  /* 题材名只认 13 个枚举：模型吐出"甜宠"这种简称就先归一，归不了一律不算 */
  function normTrack(v) {
    if (!v) return null;
    const keys = TRACKS.map((t) => t.k);
    if (keys.includes(v)) return v;
    return keys.find((k) => k.endsWith('·' + v) || k === '剧集·' + v || nameOf(k) === v) || null;
  }

  function fromSlots(r) {
    if (!r || !r.intent) return null;
    const f = CANON[r.intent];
    if (!f) return null;
    const s = Object.assign({}, r.slots);
    if (r.intent === 'track_stat') {
      s.track = normTrack(s.track);
      if (!s.track) return null;
    }
    if (r.intent === 'duration_band') {
      const lo = Number(s.lo), hi = Number(s.hi);
      if (!isFinite(lo) || !isFinite(hi) || hi <= 0 || lo < 0 || hi > 600) return null;
      s.lo = lo; s.hi = hi;
    }
    if (r.intent === 'word_lift') {
      const w = String(s.word || '').trim();
      if (!w || !D.lift.some((d) => d.w === w)) return null;
      s.word = w;
    }
    const q2 = f(s);
    if (!q2) return null;
    const a2 = answer(q2);
    /* 标准问法若被后续改动改坏（比如另一个分支抢先命中），这里就是最后一道闸：
       意图对不上就当模型没答，宁可回退，也不把错误分支的结论端上去。 */
    return a2 && a2.intent === r.intent ? a2 : null;
  }

  /* 12 条标准问法自检：任一分支漂移，控制台会立刻喊出来，而不是等答辩时才发现 */
  function verifyCanon() {
    const probe = {
      track_stat: { track: DRAMA_TRACKS[0].k }, track_ranking: {}, duration_band: { lo: 3, hi: 10, form: 'single' },
      duration_median: { form: 'single' }, ai_share: {}, group_compare: {}, hot_threshold: {},
      concentration: {}, release_slot: {}, series_compare: {}, word_lift: { word: D.lift[0].w }, monthly_trend: {},
    };
    const bad = [];
    Object.keys(CANON).forEach((k) => {
      const ok = fromSlots({ intent: k, slots: probe[k] });
      if (!ok) { bad.push(k); console.warn('[问答] 标准问法失效，意图=' + k + '，请检查 answer() 的分支顺序'); }
    });
    return bad;
  }

  async function ask(q) {
    if (!q.trim()) return;
    $('#chat-log').classList.add('has-thread');
    pushMsg('me', q);
    $('#ask').value = '';

    const paint = (spec, meta) => {
      pushMsg('bot', spec.text, spec.chart);
      const obj = Object.assign({ intent: spec.intent }, spec.params || {});
      if (meta) obj.parsed_by = meta.model;
      $('#paramBox').innerHTML = JSON.stringify(obj, null, 2)
        .replace(/"([^"]+)":/g, '<span class="k">"$1"</span>:');
    };

    const a0 = answer(q);
    /* 快路径：本地认得出就直接算，不联网、不花钱、零等待 */
    if (a0.intent !== 'fallback') {
      if (STILL) { paint(a0); return; }
      const w0 = pushMsg('bot', '<span style="color:#7b95ab">正在按参数取数…</span>');
      setTimeout(() => { w0.remove(); paint(a0); }, 260);
      return;
    }

    /* 慢路径：只有认不出来才叫模型，且带上限流与超时 */
    const wait = pushMsg('bot', '<span style="color:#7b95ab">本地规则没认出来，正在让模型翻译问法…</span>');
    let r = null;
    try { r = await QALLM.parse(q); } catch (e) { r = null; }
    wait.remove();

    if (r && r.error) {
      const why = r.error === 'rate'
        ? '提问太频繁：每分钟最多 5 次模型翻译，稍等几秒再问。常见问法不走模型，不受这条限制。'
        : `模型这一步没走通：${r.message || '未知原因'}`;
      paint({
        intent: r.error,
        params: { limit: '5/min', fallback: 'local_rules' },
        text: `${why}<br>已回退到本地规则解析。`,
      });
      return;
    }
    const b = r ? fromSlots(r) : null;
    if (b) { paint(b, { model: r.model }); return; }

    /* 参数没对上，多半是开放式问题（"为什么…""有什么局限"）——
       这类翻不成槽位，交给 RAG：先检索项目文档，再带出处作答。
       服务端已做检索阈值把关，检索不到会回 grounded:false，这里就落回标准回答。 */
    if (window.QALLM && QALLM.rag) {
      const w2 = pushMsg('bot', '<span style="color:#7b95ab">正在检索项目文档，准备带出处作答…</span>');
      let g = null;
      try { g = await QALLM.rag(q); } catch (e) { g = null; }
      w2.remove();
      /* degraded=true 表示检索到了资料但模型不可用（断网/额度）；
         这时 qa.js 会返回 null，走回退。给一句明确提示，
         免得用户以为「这问题系统答不上」而不是「模型连不上」。 */
      if (g && g.degraded) {
        pushMsg('bot', '<span style="color:#7b95ab">开放式问答需要调用模型，当前模型不可用'
          + '（通常是没连校园网/VPN）。已改用本地规则作答。</span>');
      }
      if (g && g.answer && g.grounded) {
        const src = (g.sources || []).slice(0, 4)
          .map((s, i) => `[${i + 1}] ${esc(s.source)} · ${esc(s.heading)}`)
          .join('<br>');
        pushMsg('bot', esc(g.answer).replace(/\n/g, '<br>') +
          (src ? `<div class="rag-src">出处<br>${src}</div>` : ''));
        return;
      }
    }
    paint(a0);
  }

  /* ------------------------------------------------------------ 视图切换 */
  const META = {
    overview: ['01', '内容全景', '短剧内容的规模、构成与走势'],
    compass: ['02', '题材分布', '各题材的内容量与播放水平'],
    anatomy: ['03', '热门规律', '播放集中度 · 标题用词 · 互动结构'],
    atlas: ['04', '相似内容', '同类作品在形态地图上的分布'],
    oracle: ['05', '智能问答', '自然语言查询，参数全程可见'],
  };
  const RENDER = { overview: renderOverview, compass: renderCompass, anatomy: renderAnatomy, atlas: renderAtlas, oracle: () => {} };

  function go(view) {
    S.view = view;
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    const [no, zh, en] = META[view];
    $('#viewNo').textContent = no;
    $('#viewTitle').textContent = zh;
    $('#viewSub').textContent = en;
    $$('.view').forEach((v) => v.classList.toggle('on', v.id === 'view-' + view));
    $('#main').scrollTop = 0;
    if (location.hash.slice(1) !== view) history.replaceState(null, '', '#' + view);
    RENDER[view]();
  }

  /* ------------------------------------------------------------ 初始化 */
  function initMotes() {
    const box = $('#motes');
    const n = window.matchMedia('(max-width: 820px)').matches ? 8 : 16;
    for (let i = 0; i < n; i++) {
      const s = document.createElement('span');
      const size = 1 + Math.random() * 2.4;
      s.className = 'mote';
      s.style.width = size + 'px';
      s.style.height = size + 'px';
      s.style.left = Math.random() * 100 + '%';
      s.style.top = (70 + Math.random() * 40) + '%';
      s.style.animationDuration = (26 + Math.random() * 34) + 's';
      s.style.animationDelay = (-Math.random() * 40) + 's';
      s.style.setProperty('--dx', (Math.random() * 80 - 40) + 'px');
      s.style.setProperty('--o', (0.18 + Math.random() * 0.45).toFixed(2));
      s.style.filter = `blur(${Math.random() > 0.6 ? 1.2 : 0}px)`;
      box.appendChild(s);
    }
  }

  /* 题材清单来自导出数据（meta.tracks），前端不再各写一份 */
  const TRACKS = (D.meta.tracks || []).slice();
  // 基准池（题材不可辨）不作为可选题材，单独出现在列表末尾
  const OPT_TRACKS = TRACKS.filter((t) => !t.baseline);
  const BASE_TRACK = TRACKS.find((t) => t.baseline) || null;
  const BASE_K = BASE_TRACK ? BASE_TRACK.k : '';

  /* 题材门槛（2026-12-06 统一为一条）：
     早先分两套——四象限按「取前 6」、雷达按「前 6」，另有一条 100 条门槛只管四象限；
     结果校园青春（198）、家庭伦理（178）够样本却不在雷达候选里，同一页两套可比范围。
     现在只有一个判据：样本量 ≥ MIN_SHOW 才参与对比（当前 8 个题材），
     低于门槛的仍计入 4,891，只是不单列、不参与排名。 */
  const MIN_SHOW = 100;
  /* 只保留「剧情正片」这一支的题材。
     全站数据已经只含剧情正片（build_dataset.py 在建表时剔除教程/颜值/解说），
     这里再按 role 过滤一次，是为了防止旧数据文件混进来时口径失守。 */
  const DRAMA = '剧情正片';
  const DRAMA_TRACKS = TRACKS.filter((t) => t.role === DRAMA);
  const DRAMA_N = DRAMA_TRACKS.reduce((a, b) => a + b.n, 0);
  /* 够样本量的题材（含基准池），四象限、雷达、下拉共用这一份 */
  const SHOW_TRACKS = DRAMA_TRACKS.filter((t) => t.baseline || t.n >= MIN_SHOW);
  const HIDDEN_TRACKS = DRAMA_TRACKS.filter((t) => !t.baseline && t.n < MIN_SHOW)
    .sort((a, b) => b.n - a.n);
  /* 参与对比与排名的题材：≥ MIN_SHOW 且非基准池 */
  const FEATURED_KEYS = SHOW_TRACKS.filter((t) => !t.baseline)
    .sort((a, b) => b.n - a.n).map((t) => t.k);
  const FEATURED = TRACKS.filter((t) => FEATURED_KEYS.includes(t.k));
  /* 问数里 top_k 的默认值跟着对比池走，不再另写一个 6 */
  const TOP_K = FEATURED_KEYS.length;
  /* 雷达候选 = 对比池，与四象限、下拉完全同源 */
  const RADAR_POOL = SHOW_TRACKS.filter((t) => !t.baseline).sort((a, b) => b.n - a.n);
  /* 未达门槛的剧情小类：题材排行等需要排名的场合排除，排序说明里报个数 */
  const SIDE_TRACKS = HIDDEN_TRACKS;
  const isFeatured = (k) => FEATURED_KEYS.includes(k);
  const isDrama = (r) => r.ro === DRAMA;

  /* 页头副标题不写死题材个数：门槛调整时数字会变，写死就得回来改。 */
  META.compass[2] = '供给、效率与发布节律';

  function fillTrackSelect() {
    /* 下拉与四象限共用 SHOW_TRACKS：能选到的就是图上画得出的，反之亦然。
       上一版把 12 个题材全塞进下拉，却没同步四象限的 shown 过滤条件
       （那里还要求 isFeatured），于是选中校园青春这类"够样本但不进前 6"的题材时，
       图里一个点都不剩，只剩「n 0」和一个空画布。 */
    const pool = SHOW_TRACKS.filter((t) => !t.baseline).sort((a, b) => b.n - a.n);
    const baseOpt = SHOW_TRACKS.find((t) => t.baseline);
    const cur = S.cat;
    $('#f-cat').innerHTML = `<option value="all">全部题材（${DRAMA_N.toLocaleString()}）</option>` +
      pool.map((t) => `<option value="${t.k}" ${t.k === cur ? 'selected' : ''}>${nameOf(t.k)}（${t.n}）</option>`).join('') +
      (baseOpt
        ? `<option value="${baseOpt.k}" ${baseOpt.k === cur ? 'selected' : ''}>${nameOf(baseOpt.k)} · 基准池（${baseOpt.n}）</option>`
        : '');
    if (!SHOW_TRACKS.some((t) => t.k === cur)) S.cat = 'all';
    $('#f-cat').value = S.cat;
  }

  function initFilters() {
    $('#f-cat').onchange = (e) => {
      S.cat = e.target.value;
      refresh();
    };
    fillTrackSelect();
  }

  function refresh() {
    const rows = base();
    $('#snapN').textContent = rows.length.toLocaleString() + ' 条';
    RENDER[S.view]();
  }

  function init() {
    initMotes();
    initFilters();

    const snap = D.meta.generated.slice(0, 10).replace(/-/g, '.');
    $('#railSnap').textContent = snap;
    $('#snapN').textContent = R.length.toLocaleString() + ' 条';

    $$('.nav-item').forEach((b) => b.onclick = () => go(b.dataset.view));

    // 问数区
    $('#presets').innerHTML = PRESETS.map((p) => `<button class="chip">${p}</button>`).join('');
    $$('#presets .chip').forEach((b) => b.onclick = () => ask(b.textContent));
    $('#ask-btn').onclick = () => ask($('#ask').value);
    $('#ask').addEventListener('keydown', (e) => { if (e.key === 'Enter') ask(e.target.value); });

    pushMsg('bot', `本平台收录 B 站 <b>${R.length.toLocaleString()} 条</b>短剧正片（2026 年 1–11 月），按标题题材归入 <b>${OPT_TRACKS.length} 个题材</b>（样本 ≥${MIN_SHOW} 条的 ${FEATURED.length} 个参与比较）；
      ${BASE_TRACK ? '另有 <b>' + BASE_TRACK.n.toLocaleString() + ' 条</b>题材未标注的记录' : ''}单列为「基准池」，仅作对照，不参与题材排序。
      可询问题材对比、时长分布、发布时段、标题用词与播放集中度。`);

    // 对标器
    $('#m-cat').onchange = () => { S.craft.cat = $('#m-cat').value; runCraft(); };
    $('#m-dur').oninput = (e) => {
      S.craft.dur = +e.target.value;
      $('#m-dur-v').textContent = S.craft.dur + ' 分钟';
      e.target.style.setProperty('--p', ((S.craft.dur - 1) / 119 * 100) + '%');
      runCraft();
    };
    $$('#m-form .chip').forEach((b) => b.onclick = () => {
      if ('s' in b.dataset) S.craft.series = +b.dataset.s;
      if ('ai' in b.dataset) S.craft.ai = +b.dataset.ai;
      $$('#m-form .chip').forEach((x) => {
        if ('s' in x.dataset) x.classList.toggle('on', +x.dataset.s === S.craft.series);
        if ('ai' in x.dataset) x.classList.toggle('on', +x.dataset.ai === S.craft.ai);
      });
      runCraft();
    });
    $('#m-run').onclick = runCraft;

    window.addEventListener('resize', () => {
      $$('.chart').forEach((el) => { if (el.__chart) el.__chart.resize(); });
    });

    // 深链：支持 #atlas 与 ?view=atlas 两种写法（微信/文档里链接常被截掉 hash）
    const QS = new URLSearchParams(location.search);
    // 题材深链：?cat=剧集·总裁豪门 —— 分享"看这一类"的链接时不用对方再点一次下拉
    const preCat = QS.get('cat');
    if (preCat && TRACKS.some((t) => t.k === preCat)) { S.cat = preCat; fillTrackSelect(); }
    const deep = location.hash.slice(1) || (QS.get('view') || '');
    go(META[deep] ? deep : 'overview');

    // 问数深链：?q=哪个题材最容易起量 —— 打开即出答案，链接可直接转发
    const pre = QS.get('q');
    if (pre) {
      go('oracle');
      if (STILL) ask(pre);
      else setTimeout(() => ask(pre), 60);
    }

    /* 标准问法自检：模型翻译出来的参数最终要落到这 12 条上，
       任一条被后续改动挤到别的分支，控制台会立刻报出来。 */
    const canFail = verifyCanon();
    if (QS.get('selftest') === '1') {
      document.title = 'CANON=' + (canFail.length ? canFail.join('|') : 'OK');
    }
    if (QS.get('selftest') === '2') {
      QALLM.parse('帮我看看最近哪类内容更值得做').then((r) => {
        document.title = 'LLM=' + JSON.stringify({ r, s: QALLM.state() });
      });
    }
    if (QS.get('selftest') === '3') {
      QALLM.probe().then((r) => { document.title = 'PROBE=' + JSON.stringify(r); });
    }
  }

  /* 只读测试入口：供 tests/qa_harness.js 直接调用真实的规则解析与自检，
     不改动任何运行时行为（仅挂一个引用）。 */
  window.__QA_TEST__ = { answer, verifyCanon, catsIn, fromSlots, normTrack, pushMsg, esc, answers12: () => verifyCanon() };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
