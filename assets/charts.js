/* ============================================================================
   图表层：全部基于 ECharts，统一晴空主题
   约定：图例带方框、置于右侧；坐标轴不画全框；提示框为白玻璃卡片
   ========================================================================== */
(function () {
  const C = {
    ai: '#3a6ea5',
    aiDeep: '#2b5580',
    human: '#c08552',
    humanDeep: '#9a6739',
    mint: '#2aa79b',
    rose: '#d2698a',
    dim: '#9db2c4',
    ink: '#0e3453',
  };
  /* 星期在数据里是 0–6（0 = 周日），全站统一用这张表，别再写 [w-1] */
  const DAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const FONT = "'Microsoft YaHei','PingFang SC',sans-serif";
  const NUM = "Bahnschrift,'DIN Alternate','Segoe UI',sans-serif";
  const AXIS = 'rgba(58,110,165,.22)';
  const GRID = 'rgba(58,110,165,.10)';
  const LABEL = '#54748f';

  const fmt = (n) => {
    n = Number(n) || 0;
    /* 小数点后恰好是 0 时不留".0"：1.0 万 对轴刻度是噪声，1 万 才是刻度该有的样子。
       非整数值（1.3 万、8.5 万）照旧保留一位。 */
    const trim = (s) => s.replace(/\.0$/, '');
    if (n >= 1e8) return trim((n / 1e8).toFixed(n >= 1e9 ? 0 : 1)) + ' 亿';
    if (n >= 1e4) return trim((n / 1e4).toFixed(n >= 1e5 ? 0 : 1)) + ' 万';
    return Math.round(n).toLocaleString();
  };
  const pct = (v, d = 1) => (v * 100).toFixed(d) + '%';
  /* 图上显示的名：题材键带“剧集·”前缀，基准池的键叫“剧集·泛剧情”，
     直接显示等于让人猜这是什么。 */
  const DISP = (n) => (String(n) === '剧集·泛剧情' ? '基准池' : String(n).replace(/^剧集·/, ''));

  const tip = {
    backgroundColor: 'rgba(255,255,255,.97)',
    borderColor: 'rgba(84,140,190,.22)',
    borderWidth: 1,
    padding: [10, 13],
    textStyle: { color: '#2f5475', fontSize: 12.5, fontFamily: FONT, lineHeight: 19 },
    extraCssText: 'border-radius:10px;box-shadow:0 20px 40px -26px rgba(30,90,150,.55);backdrop-filter:blur(10px);',
  };

  const legendBox = (extra) => Object.assign({
    orient: 'vertical',
    right: 2,
    top: 'middle',
    itemWidth: 9,
    itemHeight: 9,
    itemGap: 11,
    backgroundColor: 'rgba(255,255,255,.95)',
    borderColor: 'rgba(84,140,190,.22)',
    borderWidth: 1,
    borderRadius: 8,
    padding: [9, 11],
    textStyle: { color: '#456785', fontSize: 12, fontFamily: FONT, padding: [0, 0, 0, 2] },
  }, extra || {});

  /* 横向图例，贴在图的上沿。
     右侧竖排图例在洛伦兹曲线、提升度散点这类"右上角有数据"的图上会直接压住曲线，
     读者会把图例的边框当成图形的一部分——所以这类图把图例挪到画布顶部。 */
  const legendRow = (data, extra) => Object.assign(legendBox({ data }), {
    orient: 'horizontal',
    left: 4,
    right: 'auto',
    top: 2,
    itemGap: 18,
    itemWidth: 10,
    itemHeight: 10,
  }, extra || {});

  const catAxis = (data, extra) => Object.assign({
    type: 'category',
    data,
    axisLine: { lineStyle: { color: AXIS } },
    axisTick: { show: false },
    axisLabel: { color: LABEL, fontSize: 12, fontFamily: FONT },
  }, extra || {});

  const valAxis = (extra) => Object.assign({
    type: 'value',
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: GRID, type: 'dashed' } },
    axisLabel: { color: LABEL, fontSize: 12, fontFamily: NUM },
  }, extra || {});

  const grad = (c1, c2, vertical = true) => new echarts.graphic.LinearGradient(
    0, 0, vertical ? 0 : 1, vertical ? 1 : 0,
    [{ offset: 0, color: c1 }, { offset: 1, color: c2 }]
  );

  function mount(el, option, opts) {
    const old = echarts.getInstanceByDom(el);
    if (old) old.dispose();
    const ch = echarts.init(el, null, Object.assign({ renderer: 'canvas' }, opts || {}));
    ch.setOption(option);
    el.__chart = ch;
    return ch;
  }

  const base = {
    animationDuration: 900,
    animationEasing: 'cubicOut',
    textStyle: { fontFamily: FONT, color: '#2f5475' },
    tooltip: tip,
  };

  /* ------------------------------------------------------------------ 1-1 */
  function catBar(el, rows) {
    /* 有 val 时按 val 排（问数里的题材排行是按播放中位排的，条长也是中位），
       否则按内容量排——两种都不能让"条最长的那根"跟标题说的不是一回事。 */
    const byVal = rows.length > 0 && rows.every((d) => d.val != null);
    const data = rows.slice().sort((a, b) => (byVal ? a.val - b.val : a.n - b.n));
    mount(el, Object.assign({}, base, {
      grid: { left: 10, right: 58, top: 12, bottom: 6, containLabel: true },
      tooltip: Object.assign({}, tip, {
        formatter: (p) => {
          const d = data[p.dataIndex];
          return `<b style="color:#14507e">${DISP(d.c)}</b><br>
            内容量　<b>${d.n.toLocaleString()}</b> 条（${pct(d.n / d.total)}）<br>
            播放中位　<b>${fmt(d.med)}</b> 次`;
        },
      }),
      xAxis: valAxis({ splitLine: { show: false }, axisLabel: { show: false } }),
      yAxis: catAxis(data.map((d) => DISP(d.c)), {
        axisLine: { show: false },
        /* interval:0 保证 14 条一条不漏；标签去掉"剧集·"前缀，横条本来就分组着色 */
        axisLabel: {
          interval: 0, color: '#3d5f7f', fontSize: 12, fontFamily: FONT,
        },
      }),
      series: [{
        type: 'bar',
        data: data.map((d) => ({
          /* val / lab 可选：问数里的"词效果"图要按播放中位画条，不能按内容量 */
          value: d.val != null ? d.val : d.n,
          itemStyle: d.tone
            ? { color: d.tone, opacity: d.op == null ? 0.82 : d.op, borderRadius: [0, 6, 6, 0] }
            : { color: grad('#8cc7ec', '#2e86d9', false), borderRadius: [0, 6, 6, 0] },
        })),
        barWidth: 9,
        showBackground: true,
        backgroundStyle: { color: 'rgba(58,110,165,.07)', borderRadius: 6 },
        label: {
          show: true, position: 'right', distance: 8,
          color: '#54748f', fontSize: 12, fontFamily: NUM,
          formatter: (p) => (data[p.dataIndex].lab != null
            ? data[p.dataIndex].lab
            : data[p.dataIndex].n.toLocaleString()),
        },
        emphasis: { itemStyle: { opacity: 1 } },
      }],
    }));
  }

  /* ------------------------------------------------------------------ 1-2 */
  function donut(el, parts, centerLabel, centerValue) {
    mount(el, Object.assign({}, base, {
      tooltip: Object.assign({}, tip, {
        formatter: (p) => `<b style="color:#14507e">${p.name}</b><br>${p.value.toLocaleString()} 条（${Number(p.percent).toFixed(1)}%）`,
      }),
      title: {
        text: centerValue, subtext: centerLabel,
        left: 'center', top: '40%',
        textStyle: { color: '#0d3352', fontSize: 30, fontFamily: NUM, fontWeight: 500 },
        subtextStyle: { color: '#6f8ba3', fontSize: 12, fontFamily: FONT, letterSpacing: 2 },
      },
      series: [{
        type: 'pie',
        radius: ['56%', '78%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: true,
        padAngle: 1.5,
        itemStyle: { borderColor: '#ffffff', borderWidth: 3, borderRadius: 3 },
        label: {
          color: '#3d5f7f', fontSize: 12, fontFamily: FONT,
          formatter: (p) => `${p.name}\n${Number(p.percent).toFixed(1)}%`,
          lineHeight: 15,
        },
        labelLine: { length: 10, length2: 12, lineStyle: { color: 'rgba(58,110,165,.26)' } },
        data: parts.map((d, i) => ({
          name: d.name, value: d.value,
          itemStyle: { color: [C.ai, C.aiDeep, C.human, C.humanDeep][i % 4] },
        })),
        emphasis: { scaleSize: 6, itemStyle: { shadowBlur: 24, shadowColor: 'rgba(192,133,82,.35)' } },
      }],
    }));
  }

  /* ------------------------------------------------------------------ 1-3 */
  function hist(el, bins, median) {
    mount(el, Object.assign({}, base, {
      grid: { left: 8, right: 24, top: 18, bottom: 6, containLabel: true },
      tooltip: Object.assign({}, tip, {
        formatter: (p) => `播放量 ${bins[p.dataIndex].label} 次<br><b>${p.value.toLocaleString()}</b> 条内容`,
      }),
      xAxis: catAxis(bins.map((b) => b.label), { axisLabel: { color: LABEL, fontSize: 12, fontFamily: NUM, interval: 0 } }),
      yAxis: valAxis({ splitLine: { lineStyle: { color: GRID, type: 'dashed' } } }),
      series: [{
        type: 'bar',
        data: bins.map((b) => b.n),
        barWidth: '62%',
        itemStyle: { borderRadius: [3, 3, 0, 0], color: '#4fb3a6' },
        emphasis: { itemStyle: { color: '#2aa79b' } },
        markLine: {
          silent: true, symbol: 'none',
          lineStyle: { color: 'rgba(192,133,82,.8)', type: 'dashed', width: 1 },
          label: { formatter: '中位 ' + fmt(median), color: '#9a6739', fontSize: 12, position: 'insideEndTop', rotate: 0 },
          data: [{ xAxis: bins.findIndex((b) => b.hi >= median) }],
        },
      }],
    }));
  }

  /* ------------------------------------------------------------------ 1-4 */
  function monthTrend(el, rows) {
    mount(el, Object.assign({}, base, {
      grid: { left: 8, right: 116, top: 20, bottom: 6, containLabel: true },
      legend: legendBox({ data: ['内容量', '播放中位'], right: 4 }),
      tooltip: Object.assign({}, tip, {
        trigger: 'axis',
        axisPointer: { type: 'line', lineStyle: { color: 'rgba(58,110,165,.30)', type: 'dashed' } },
        formatter: (ps) => {
          const i = ps[0].dataIndex;
          return `<b style="color:#14507e">${rows[i].m}</b><br>
            内容量 <b>${rows[i].n}</b> 条<br>播放中位 <b>${fmt(rows[i].med)}</b> 次<br>
            AI 占比 <b>${pct(rows[i].ai)}</b>`;
        },
      }),
      xAxis: catAxis(rows.map((r) => r.m.slice(5) + ' 月'), { boundaryGap: true }),
      yAxis: [
        valAxis({ name: '条', nameTextStyle: { color: LABEL, fontSize: 11.5, padding: [0, 0, 6, 0] } }),
        valAxis({
          name: '播放中位', nameTextStyle: { color: LABEL, fontSize: 11.5, padding: [0, 0, 6, 0] },
          splitLine: { show: false },
          axisLabel: { color: '#9a6739', fontSize: 12, fontFamily: NUM, formatter: (v) => fmt(v) },
        }),
      ],
      series: [
        {
          name: '内容量', type: 'bar', data: rows.map((r) => r.n), barWidth: '46%',
          itemStyle: { borderRadius: [3, 3, 0, 0], color: '#6aa7d8' },
        },
        {
          name: '播放中位', type: 'line', yAxisIndex: 1, data: rows.map((r) => r.med),
          smooth: 0.35, symbol: 'circle', symbolSize: 5,
          lineStyle: { width: 1.8, color: C.human, shadowBlur: 12, shadowColor: 'rgba(192,133,82,.5)' },
          itemStyle: { color: C.human, borderColor: '#ffffff', borderWidth: 1.5 },
          areaStyle: { color: grad('rgba(192,133,82,.16)', 'rgba(192,133,82,0)') },
        },
      ],
    }));
  }

  /* ------------------------------------------------------------------ 1-5 */
  function aiArea(el, rows) {
    mount(el, Object.assign({}, base, {
      grid: { left: 8, right: 18, top: 40, bottom: 6, containLabel: true },
      legend: legendRow(['AI 生成', '手搓'], { left: 6 }),
      tooltip: Object.assign({}, tip, {
        trigger: 'axis',
        formatter: (ps) => `<b style="color:#14507e">${rows[ps[0].dataIndex].m}</b><br>` +
          ps.map((p) => `${p.marker}${p.seriesName} <b>${p.value.toFixed(1)}%</b>`).join('<br>'),
      }),
      xAxis: catAxis(rows.map((r) => r.m.slice(5) + ' 月'), { boundaryGap: false }),
      yAxis: valAxis({
        max: 100, splitLine: { lineStyle: { color: GRID, type: 'dashed' } },
        axisLabel: { color: LABEL, fontSize: 12, fontFamily: NUM, formatter: '{value}%' },
      }),
      series: [
        {
          name: 'AI 生成', type: 'line', stack: 'all', data: rows.map((r) => +(r.ai * 100).toFixed(1)),
          smooth: 0.4, symbol: 'none', lineStyle: { width: 1.4, color: C.ai },
          areaStyle: { color: grad('rgba(58,110,165,.45)', 'rgba(58,110,165,.10)') },
        },
        {
          name: '手搓', type: 'line', stack: 'all', data: rows.map((r) => +(100 - r.ai * 100).toFixed(1)),
          smooth: 0.4, symbol: 'none', lineStyle: { width: 1.2, color: C.human },
          areaStyle: { color: grad('rgba(192,133,82,.28)', 'rgba(192,133,82,.08)') },
        },
      ],
    }));
  }

  /* ------------------------------------------------------------------ 2-1 */
  function quadrant(el, rows, med) {
    /* 颜色按内容类型（剧情/教程/颜值/解说），比按 AI 占比更好定位；
       AI 占比仍放在 tooltip 里，选题材时还会看它 */
    const toneOf = (name) => (name.startsWith('剧集·') ? C.ai
      : name === '制作教程' ? C.mint
        : name === '颜值氛围' ? C.human : C.rose);
    const short = DISP;
    /* 图例只列图里真有的类型：题材收窄到剧情正片后还留着教程/颜值/解说三项，
       等于暗示"这里本来有它们"，读者会去找根本不存在的点。 */
    const roleOf = (n) => (String(n).startsWith('剧集·') ? '剧情正片' : n);
    const ROLE_C = { '剧情正片': C.ai, '制作教程': C.mint, '颜值氛围': C.human, '解说资讯': C.rose };
    const roles = [...new Set(rows.map((d) => roleOf(d.c)))];
    /* 轴改回线性：对数轴是给"1,763 条基准池 vs 85 条小类"那种 20 倍跨度准备的，
       口径收窄后只剩 7 个点、跨度 8 倍，对数轴反而让 ECharts 只吐出一个数量级刻度，
       横轴只剩「1000」、纵轴只剩「1.0 万」，等于没有刻度。 */
    const xmin = 0;
    const xmax = Math.ceil(Math.max(...rows.map((d) => d.n)) * 1.08 / 500) * 500;
    const ymin = Math.floor(Math.min(...rows.map((d) => d.med)) * 0.8 / 1000) * 1000;
    const ymax = Math.ceil(Math.max(...rows.map((d) => d.med)) * 1.12 / 1000) * 1000;

    /* 同一根轴上不能一半写「9,000」一半写「1.2 万」：fmt 在 1 万处切换单位，
       纵轴跨度只有 3,000–14,000 时就出现两种写法并排，读者得先换算再比较。
       刻度用同一个单位：量级不到 10 万就老实写千分位整数。 */
    const yLab = ymax >= 1e5
      ? (v) => (v >= 1e4
        ? (v / 1e4).toFixed(v >= 1e5 ? 0 : 1).replace(/\.0$/, '') + ' 万'
        : Math.round(v).toLocaleString())
      : (v) => Math.round(v).toLocaleString();

    /* 标签排布：早先按"列"分组、列内依次给 上／右／下／左，遇到 178 / 198 / 215 / 228 / 254
       这五个横轴位置几乎重合的题材就没法看了——8,282 与 7,772 在画布上只差 11px，
       给下面那个分到"右"，标签正好压在再下面那个气泡上。
       改成按像素位置贪心避让：每个标签试 8 个候选方位（上下左右 + 上下各左右推 34px），
       挑与其它气泡、已放好的标签重叠面积最小的那个。位置由数据现算，样本分布变了也不会失效。 */
    const gridL = 88, gridR = roles.length > 1 ? 118 : 34, gridT = 26, gridB = 26;
    const W = el.clientWidth || 760, H = el.clientHeight || 330;
    /* containLabel 之后的绘图区宽度没法直接问 ECharts，这里留够 y 轴刻度文字（约 52px）与 x 轴刻度（约 34px） */
    const pw = Math.max(160, W - gridL - gridR - 52);
    const ph = Math.max(90, H - gridT - gridB - 34);
    const x0px = gridL + 52, y0px = gridT;
    const toPx = (n) => x0px + ((n - xmin) / (xmax - xmin || 1)) * pw;
    const toPy = (m) => y0px + (1 - (m - ymin) / (ymax - ymin || 1)) * ph;
    const radOf = (d) => Math.max(10, Math.min(26, Math.sqrt(d.play) / 240)) / 2;
    const LH = 16;
    const labW = (t) => [...String(t)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 11.5 : 6.6), 0) + 12;
    const CAND = [
      { pos: 'top', dx: 0 }, { pos: 'bottom', dx: 0 },
      { pos: 'right', dx: 0 }, { pos: 'left', dx: 0 },
      { pos: 'top', dx: 34 }, { pos: 'top', dx: -34 },
      { pos: 'bottom', dx: 34 }, { pos: 'bottom', dx: -34 },
    ];
    const boxOf = (c, d, w) => {
      const bx = toPx(d.n), by = toPy(d.med), r = radOf(d);
      let cx = bx + c.dx;
      let cy = by;
      if (c.pos === 'top') cy = by - r - 5 - LH / 2;
      else if (c.pos === 'bottom') cy = by + r + 5 + LH / 2;
      else if (c.pos === 'right') cx = bx + r + 4 + w / 2;
      else cx = bx - r - 4 - w / 2;
      return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - LH / 2, y1: cy + LH / 2 };
    };
    const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) *
      Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    const bubbles = rows.map((d) => {
      const r = radOf(d);
      const bx = toPx(d.n), by = toPy(d.med);
      return { x0: bx - r, x1: bx + r, y0: by - r, y1: by + r };
    });
    /* 气泡大的先摆（容易被挡），同分时按数据顺序 */
    const order = rows.map((_, i) => i).sort((a, b) => radOf(rows[b]) - radOf(rows[a]));
    const placed = [];
    const picked = rows.map(() => CAND[0]);
    order.forEach((i) => {
      const w = labW(short(rows[i].c));
      let best = null, bestScore = Infinity;
      CAND.forEach((c) => {
        const box = boxOf(c, rows[i], w);
        let s = 0;
        placed.forEach((p) => { s += 120 * overlap(box, p); });
        bubbles.forEach((b, j) => { if (j !== i) s += 900 * overlap(box, b); });
        /* 出界同样算冲突：标签被卡片边缘裁掉比压字更难读 */
        const out = Math.max(0, x0px - box.x0) + Math.max(0, box.x1 - (x0px + pw)) +
          Math.max(0, y0px - box.y0) + Math.max(0, box.y1 - (y0px + ph));
        s += 400 * out;
        if (s < bestScore) { bestScore = s; best = c; }
      });
      picked[i] = best;
      placed.push(boxOf(best, rows[i], w));
    });

    /* 四象限按两条中位线切四块，区域含义写在页面说明里；
       原先在图角标注区块名，气泡上移后会与标签撞在一起，故不再绘制。 */
    const zone = (x0, y0, x1, y1) => [{ xAxis: x0, yAxis: y0 }, { xAxis: x1, yAxis: y1 }];
    const zones = [
      zone(xmin, med.med, med.n, ymax),
      zone(med.n, med.med, xmax, ymax),
      zone(xmin, ymin, med.n, med.med),
      zone(med.n, ymin, xmax, med.med),
    ];

    mount(el, Object.assign({}, base, {
      /* 左边距要同时容下"播放中位（次）"这条竖排轴名和刻度数字：containLabel 只算刻度宽度，
         不算轴名——轴名距轴 62px，而"1.4 万"这类刻度本身就要占 44px，两段相加正好互相压。
         所以 padding 与 nameGap 一起调，只加 line 不加 nameGap 没有用。 */
      grid: { left: 88, right: roles.length > 1 ? 118 : 34, top: 26, bottom: 26, containLabel: true },
      /* 只剩一种内容类型时图例没有意义（全部点都是同一色），直接不画 */
      legend: roles.length > 1 ? legendBox({
        data: roles,
        itemWidth: 8, itemHeight: 8, itemGap: 12,
        formatter: (n) => n,
      }) : { show: false },
      tooltip: Object.assign({}, tip, {
        formatter: (p) => {
          const d = rows.find((r) => r.c === p.name) || {};
          return `<b style="color:#14507e">${d.c}</b><br>
            内容量 <b>${d.n.toLocaleString()}</b> 条<br>
            播放中位 <b>${fmt(d.med)}</b> 次<br>
            总播放 <b>${fmt(d.play)}</b><br>
            AI 占比 <b>${pct(d.ai)}</b><br>
            占全样本 <b>${pct(d.n / d.total)}</b>`;
        },
      }),
      xAxis: valAxis({
        type: 'value', name: '内容量（条）', nameLocation: 'middle', nameGap: 30,
        nameTextStyle: { color: LABEL, fontSize: 12, padding: [0, 0, 0, 0] },
        min: xmin, max: xmax,
        splitLine: { lineStyle: { color: GRID, type: 'dashed' } },
        axisLabel: { color: LABEL, fontSize: 11.5, fontFamily: NUM, formatter: (v) => fmt(v),
          hideOverlap: true, showMinLabel: false, showMaxLabel: false },
      }),
      yAxis: valAxis({
        type: 'value', name: '播放中位（次）', nameLocation: 'middle', nameGap: 62,
        nameTextStyle: { color: LABEL, fontSize: 12 },
        min: ymin, max: ymax,
        splitLine: { lineStyle: { color: GRID, type: 'dashed' } },
        axisLabel: { color: LABEL, fontSize: 11.5, fontFamily: NUM, formatter: yLab,
          hideOverlap: true, showMinLabel: false, showMaxLabel: false },
      }),
      series: [
        {
          name: '题材', type: 'scatter', z: 6,
          data: rows.map((d, i) => ({
            name: d.c, value: [d.n, d.med],
            symbolSize: Math.max(10, Math.min(26, Math.sqrt(d.play) / 240)),
            label: { position: picked[i].pos, offset: [picked[i].dx, 0] },
            itemStyle: {
              color: toneOf(d.c), opacity: 0.74,
              shadowBlur: 22, shadowColor: toneOf(d.c), borderColor: 'rgba(255,255,255,.9)', borderWidth: 0.8,
            },
          })),
          /* 位置已在 data 里逐点算好（picked），这里只给个默认值；
             labelLayout 不能再开 moveOverlap——shiftY 会把算好的位置重新推一遍。 */
          label: {
            show: true, position: 'top',
            color: '#2f5578', fontSize: 11.5, fontFamily: FONT,
            /* 白底小标签：偶尔仍会贴到气泡边缘，白底保证字压不坏 */
            backgroundColor: 'rgba(255,255,255,.88)', padding: [2, 5], borderRadius: 4,
            formatter: (p) => short(p.name),
          },
          /* 不隐标签：隐掉之后读者对着几个气泡不知道该谁是谁，宁可让位也不删 */
          labelLayout: { hideOverlap: false },
          emphasis: { scale: 1.12, itemStyle: { opacity: 1 } },
          markArea: {
            silent: true,
            itemStyle: { color: 'rgba(58,110,165,.035)' },
            label: { show: false },
            data: zones,
          },
          markLine: {
            silent: true, symbol: 'none',
            lineStyle: { color: 'rgba(58,110,165,.42)', type: 'dashed', width: 1 },
            label: { show: false },
            data: [{ xAxis: med.n }, { yAxis: med.med }],
          },
        },
        /* 只为图例出方块用，本身不落点；只画当前真有的类型 */
        ...roles.map((r) => ({ name: r, type: 'scatter', data: [], itemStyle: { color: ROLE_C[r] } })),
      ],
    }));
  }

  /* ------------------------------------------------------------------ 2-2 */
  function radar(el, namelist, series) {
    mount(el, Object.assign({}, base, {
      /* 六条线同图，图例竖排在右侧；填充压到很浅，只保留线条辨认形状。
         选中单个题材时图例只留它一项——五个灰项排在一起只会占地方。 */
      legend: legendBox({
        data: series.filter((s) => !s.dim).map((s) => s.name),
        top: 'middle', right: 2, itemGap: 9,
        textStyle: { color: '#456785', fontSize: 11.5, fontFamily: FONT, padding: [0, 0, 0, 2] },
      }),
      tooltip: tip,
      radar: {
        center: ['40%', '52%'],
        radius: '58%',
        indicator: namelist.map((n) => ({ name: n, max: 100 })),
        axisName: { color: '#54748f', fontSize: 12, fontFamily: FONT },
        splitLine: { lineStyle: { color: 'rgba(58,110,165,.14)' } },
        splitArea: { areaStyle: { color: ['rgba(58,110,165,.04)', 'rgba(58,110,165,0)'] } },
        axisLine: { lineStyle: { color: 'rgba(58,110,165,.13)' } },
      },
      series: [{
        type: 'radar',
        /* 8 条线同图时 1.8px 的线宽会糊成一团彩网，压到 1.5；
           线多到 4 条以上就完全去掉填充——几层半透明色叠在一起比线条本身还重，
           反而看不出形状，只留描边。 */
        symbolSize: 2.5,
        data: series.map((s) => {
          const lit = series.filter((x) => !x.dim).length;
          /* 选中单个题材时，其余压成浅灰细线留在图上作参照，而不是删掉 */
          const solo = lit === 1 && series.length > 1;
          const fill = lit <= 3 ? 0.07 : 0;
          return {
            name: s.name,
            value: s.values,
            z: s.dim ? 1 : 3,
            lineStyle: { width: s.dim ? 1.1 : 1.5, color: s.dim ? '#c3d0dc' : s.color },
            itemStyle: { color: s.dim ? '#c3d0dc' : s.color },
            areaStyle: { color: s.dim ? '#c3d0dc' : s.color, opacity: s.dim ? 0.04 : (solo ? 0.12 : fill) },
          };
        }),
      }],
    }));
  }

  /* ------------------------------------------------------------------ 2-3 */
  /* opt.labels：列标签（样本薄的题材按 6 小时合档时传 4 个时段名）
     opt.unit：提示框里列名的单位后缀，默认 "时"，合档时传 "个时段" */
  function heat(el, rows, cols, cells, max, opt) {
    const o = opt || {};
    const labels = o.labels || cols.map((h) => String(h).padStart(2, '0'));
    const data = [];
    cells.forEach((c, i) => data.push([i % cols.length, Math.floor(i / cols.length), c.v]));
    mount(el, Object.assign({}, base, {
      grid: { left: 46, right: 74, top: 18, bottom: 34 },
      tooltip: Object.assign({}, tip, {
        formatter: (p) => {
          const w = rows[p.value[1]];
          const c = cells[p.dataIndex];
          const head = o.labels
            ? labels[p.value[0]]
            : `${String(cols[p.value[0]]).padStart(2, '0')}:00`;
          return `<b style="color:#14507e">${DAY[w]} ${head}</b><br>
            播放中位 <b>${fmt(c.v)}</b> 次<br>样本 <b>${c.n}</b> 条`;
        },
      }),
      xAxis: catAxis(labels, {
        splitArea: { show: false },
        axisLabel: {
          color: LABEL, fontSize: o.labels ? 12 : 11.5, fontFamily: o.labels ? FONT : NUM,
          interval: o.labels ? 0 : 1,
        },
      }),
      yAxis: catAxis(rows.map((w) => DAY[w]), {
        /* 类目轴默认自下而上排，周一会跑到最底下；反转后周一在顶、周日在底 */
        inverse: true,
        splitArea: { show: false }, axisLine: { show: false },
        axisLabel: { color: '#54748f', fontSize: 12, fontFamily: FONT },
      }),
      visualMap: {
        min: 0, max: max, calculable: false, orient: 'vertical', right: 4, top: 'middle',
        itemWidth: 8, itemHeight: 96, text: ['高', '低'],
        textStyle: { color: '#7b95ab', fontSize: 11, fontFamily: FONT },
        inRange: { color: ['#e2f1fb', '#a8d2ee', '#5ea5d7', '#2b6698'] },
      },
      series: [{
        type: 'heatmap',
        data,
        itemStyle: { borderColor: '#ffffff', borderWidth: 1.5, borderRadius: 2 },
        emphasis: { itemStyle: { shadowBlur: 16, shadowColor: 'rgba(42,167,155,.6)' } },
      }],
    }));
  }

  /* ------------------------------------------------------------------ 2-4 */
  function durationBox(el, buckets, stats) {
    mount(el, Object.assign({}, base, {
      grid: { left: 34, right: 20, top: 18, bottom: 8, containLabel: true },
      tooltip: Object.assign({}, tip, {
        formatter: (p) => {
          const s = stats[p.dataIndex];
          return `<b style="color:#14507e">${s.label}</b><br>
            样本 <b>${s.n.toLocaleString()}</b> 条<br>
            中位 <b>${fmt(s.med)}</b> 次<br>
            四分位 <b>${fmt(s.q1)} – ${fmt(s.q3)}</b>`;
        },
      }),
      xAxis: catAxis(buckets, { axisLabel: { color: '#54748f', fontSize: 12, fontFamily: FONT, interval: 0 } }),
      yAxis: valAxis({
        type: 'log', name: '播放量（次，对数）', nameLocation: 'middle', nameGap: 52,
        nameTextStyle: { color: LABEL, fontSize: 11.5 },
        splitLine: { lineStyle: { color: GRID, type: 'dashed' } },
        /* 对数轴默认把刻度写成 10000000，和全站的"万"制对不上；统一走 fmt */
        axisLabel: { color: LABEL, fontSize: 11.5, fontFamily: NUM, formatter: (v) => fmt(v) },
      }),
      series: [{
        type: 'boxplot',
        data: stats.map((s) => [s.min, s.q1, s.med, s.q3, s.max]),
        boxWidth: [10, 26],
        itemStyle: {
          color: 'rgba(192,133,82,.10)',
          borderColor: 'rgba(192,133,82,.75)', borderWidth: 1.1,
        },
        emphasis: { itemStyle: { borderColor: '#7fb7e0', shadowBlur: 14, shadowColor: 'rgba(192,133,82,.5)' } },
      }],
    }));
  }

  /* ------------------------------------------------------------------ 3-1 */
  /* 在洛伦兹曲线上按 x 取 y：pts 是 [x%, y%] 的升序数组。
     找不到精确点就相邻两点线性插值；越界则退回 fallback。 */
  function yAtX(pts, x, fallback) {
    if (!pts || !pts.length) return fallback;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      if (x1 >= x) {
        if (x1 === x0) return y1;
        return +(y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)).toFixed(2);
      }
    }
    return pts[pts.length - 1][1];
  }

  function lorenz(el, pts, gini, topOne) {
    mount(el, Object.assign({}, base, {
      /* 图例挪到画布最上沿的独立空白带，并去掉白底边框——
         带背景的图例框压在绘图区上沿时，读者会把那个方框当成图形的一部分。 */
      grid: { left: 72, right: 84, top: 66, bottom: 8, containLabel: true },
      legend: legendRow(['实际分布', '绝对平均'], {
        top: 5, left: 6, itemGap: 16,
        backgroundColor: 'transparent', borderWidth: 0, padding: [0, 0, 2, 0],
      }),
      tooltip: Object.assign({}, tip, {
        trigger: 'axis',
        formatter: (ps) => {
          const x = ps[0].axisValue;
          return `后 ${x}% 的内容<br>贡献了 <b>${ps[0].value.toFixed(1)}%</b> 的播放`;
        },
      }),
      xAxis: valAxis({
        type: 'value', max: 100, name: '内容占比（%，由低到高）', nameLocation: 'middle', nameGap: 30,
        nameTextStyle: { color: LABEL, fontSize: 11.5 },
        axisLabel: { color: LABEL, fontSize: 12, fontFamily: NUM, formatter: '{value}%' },
      }),
      /* nameLocation 默认 'end' 会把轴名甩到轴顶外侧，画布上沿一裁就只剩半截字；
         改竖排居中（middle），再给 grid.left 留出轴名宽度。 */
      yAxis: valAxis({
        max: 100, name: '播放占比', nameLocation: 'middle', nameGap: 56,
        nameTextStyle: { color: LABEL, fontSize: 11.5 },
        axisLabel: { color: LABEL, fontSize: 12, fontFamily: NUM, formatter: '{value}%' },
      }),
      series: [
        {
          name: '绝对平均', type: 'line', data: [[0, 0], [100, 100]], symbol: 'none',
          lineStyle: { color: 'rgba(58,110,165,.34)', type: 'dashed', width: 1 },
        },
        {
          name: '实际分布', type: 'line', data: pts, smooth: 0.2, symbol: 'none',
          lineStyle: { width: 2, color: C.mint, shadowBlur: 14, shadowColor: 'rgba(42,167,155,.45)' },
          areaStyle: { color: grad('rgba(42,167,155,.22)', 'rgba(42,167,155,0)') },
          markPoint: {
            symbol: 'circle', symbolSize: 7,
            itemStyle: { color: C.rose, shadowBlur: 16, shadowColor: C.rose },
            label: { show: true, position: 'left', color: '#b3496a', fontSize: 12, formatter: '前 1%' },
            /* 标注点的 y 必须在**曲线上**取，不能把外部传入的 topOne 直接当 y：
               topOne 是「前 1% 贡献的播放占比」，而曲线在该处的实际 y 由相邻采样点决定。
               原先写死 coord:[99, topOne]，而 50 个采样点里根本没有 x=99，
               结果点被钉在曲线左上方的空处（实测错位约 25 个百分点）。
               现在按 x=99 在相邻两点间线性插值，点必然落在线上。 */
            data: [{ coord: [99, yAtX(pts, 99, topOne)] }],
          },
        },
      ],
      graphic: [{
        /* 基尼值放左上空白区（曲线贴右下），但要躲开左侧轴名与刻度：
           left 62 时会压住「播放占比」和 80% 那一列数字，右移到绘图区内的空处 */
        type: 'text', left: 126, top: 76,
        style: { text: '基尼 ' + gini.toFixed(2), fill: 'rgba(192,133,82,.85)', fontSize: 15, fontFamily: NUM, fontWeight: 500 },
      }],
    }));
  }

  /* ------------------------------------------------------------------ 3-2 */
  function pareto(el, pts) {
    mount(el, Object.assign({}, base, {
      /* 与 FIG 3-1 同因：轴名默认在轴顶外侧，被画布上沿裁掉，只剩一列残字 */
      grid: { left: 72, right: 78, top: 22, bottom: 8, containLabel: true },
      tooltip: Object.assign({}, tip, {
        formatter: (p) => `头部 <b>${p.value[0]}%</b> 创作者<br>贡献 <b>${p.value[1].toFixed(1)}%</b> 播放`,
      }),
      xAxis: valAxis({
        max: 100, name: '创作者累计占比（%，按播放降序）', nameLocation: 'middle', nameGap: 30,
        nameTextStyle: { color: LABEL, fontSize: 11.5 },
        axisLabel: { color: LABEL, fontSize: 12, fontFamily: NUM, formatter: '{value}%' },
      }),
      yAxis: valAxis({
        max: 100, name: '播放累计占比', nameLocation: 'middle', nameGap: 56,
        nameTextStyle: { color: LABEL, fontSize: 11.5 },
        axisLabel: { color: LABEL, fontSize: 12, fontFamily: NUM, formatter: '{value}%' },
      }),
      series: [{
        type: 'line', data: pts, smooth: 0.15, symbol: 'none', step: false,
        lineStyle: { width: 2, color: C.human, shadowBlur: 14, shadowColor: 'rgba(192,133,82,.4)' },
        areaStyle: { color: grad('rgba(192,133,82,.20)', 'rgba(192,133,82,0)') },
        markLine: {
          silent: true, symbol: 'none',
          lineStyle: { color: 'rgba(58,110,165,.30)', type: 'dashed' },
          label: { color: '#54748f', fontSize: 11.5, formatter: '头部 20%' },
          data: [{ xAxis: 20 }],
        },
      }],
    }));
  }

  /* ------------------------------------------------------------------ 3-3 */
  /* 词云：自绘排布（阿基米德螺线 + 网格占位），不走图表引擎。
     好处是文字永远是真实 DOM，缩放清晰、可点击、截图/打印都不会丢词。 */
  function cloud(el, words, onPick) {
    const old = echarts.getInstanceByDom(el);
    if (old) old.dispose();
    el.innerHTML = '';

    const W = el.clientWidth || 560;
    const H = el.clientHeight || 380;
    const PAD = 10;
    const host = document.createElement('div');
    host.className = 'wc-host';
    host.style.cssText = `position:relative;width:100%;height:100%;overflow:hidden`;
    el.appendChild(host);

    const items = words.slice()
      .sort((a, b) => b.value - a.value)
      .slice(0, 92);
    if (!items.length) return;

    const vmax = items[0].value;
    const vmin = items[items.length - 1].value || 1;
    const fsOf = (v) => 13 + 34 * Math.pow((v - vmin) / Math.max(1, vmax - vmin), 0.62);

    const meas = document.createElement('canvas').getContext('2d');
    const boxes = [];              // 已占位矩形
    const CELL = 3;
    const cols = Math.ceil(W / CELL);
    const rows = Math.ceil(H / CELL);
    const grid = new Uint8Array(cols * rows);

    const mark = (x0, y0, x1, y1, on) => {
      const c0 = Math.max(0, Math.floor(x0 / CELL)), c1 = Math.min(cols - 1, Math.ceil(x1 / CELL));
      const r0 = Math.max(0, Math.floor(y0 / CELL)), r1 = Math.min(rows - 1, Math.ceil(y1 / CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid[r * cols + c] = on ? 1 : 0;
    };
    const free = (x0, y0, x1, y1) => {
      if (x0 < PAD || y0 < PAD || x1 > W - PAD || y1 > H - PAD) return false;
      const c0 = Math.max(0, Math.floor(x0 / CELL)), c1 = Math.min(cols - 1, Math.ceil(x1 / CELL));
      const r0 = Math.max(0, Math.floor(y0 / CELL)), r1 = Math.min(rows - 1, Math.ceil(y1 / CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (grid[r * cols + c]) return false;
      return true;
    };

    const ink = [C.ai, C.human, C.aiDeep, C.mint, C.ai, '#5c7f9d', C.ai, C.human];
    const cx = W / 2, cy = H / 2;

    items.forEach((it, i) => {
      let fs = fsOf(it.value);
      const label = it.name;
      for (let attempt = 0; attempt < 2; attempt++) {
        meas.font = `600 ${fs.toFixed(1)}px ${FONT}`;
        const w = meas.measureText(label).width + 4;
        const h = fs * 1.16;
        let placed = null;
        const t0 = i * 0.9;
        for (let t = 0; t < 900; t += 0.28) {
          const r = 2.2 * t * 0.62;
          const x = cx + Math.cos(t0 + t) * r * 1.22;
          const y = cy + Math.sin(t0 + t) * r * 0.78;
          const x0 = x - w / 2, y0 = y - h / 2;
          if (free(x0, y0, x0 + w, y0 + h)) { placed = { x, y, w, h }; break; }
        }
        if (placed) {
          mark(placed.x - w / 2, placed.y - h / 2, placed.x + w / 2, placed.y + h / 2, 1);
          boxes.push(placed);
          const span = document.createElement('span');
          span.className = 'wc-word';
          span.textContent = label;
          span.dataset.w = label;
          span.title = `${label} · ${it.value.toLocaleString()} 条标题命中`;
          span.style.cssText = [
            `left:${(placed.x - w / 2).toFixed(1)}px`,
            `top:${(placed.y - h / 2).toFixed(1)}px`,
            `font-size:${fs.toFixed(1)}px`,
            `color:${ink[i % ink.length]}`,
            `line-height:${(h).toFixed(1)}px`,
          ].join(';');
          host.appendChild(span);
          break;
        }
        fs *= 0.82;   // 放不下就缩一号再试
      }
    });

    host.onclick = (e) => {
      const t = e.target.closest('.wc-word');
      if (t) onPick && onPick(t.dataset.w);
    };
    el.__chart = { resize: () => cloud(el, words, onPick) };   // 供全局 resize 复用
  }

  /* ------------------------------------------------------------------ 3-4 */
  function lift(el, pts, picked) {
    const up = pts.filter((d) => d.lift >= 1);
    const dn = pts.filter((d) => d.lift < 1);
    const mark = pts.find((d) => d.w === picked);
    /* 24 个词全标注会在提升度 1.5~2 那一带叠成一团乱码（实测连"男主""开局"
       都互相压住）。只给提升度最高的 6 个加常驻标签，其余靠悬停查看：
       图要传达的是"哪些词明显更高"这条趋势，不是把词表搬上画布。 */
    const TOP_LABELS = 6;
    const topUp = new Set(up.slice().sort((a, b) => b.lift - a.lift).slice(0, TOP_LABELS).map((d) => d.w));
    mount(el, Object.assign({}, base, {
      grid: { left: 20, right: 92, top: 56, bottom: 8, containLabel: true },
      legend: legendRow([`提升 ≥ 1（${up.length} 词）`, `提升 < 1（${dn.length} 词）`]),
      tooltip: Object.assign({}, tip, {
        formatter: (p) => `<b style="color:#14507e">${p.name}</b><br>
          ${p.value[0]} 条标题命中<br>播放中位 ${fmt(p.value[2])}次<br>
          提升度 <b>${p.value[1].toFixed(2)}</b>`,
      }),
      xAxis: valAxis({
        type: 'log', name: '命中该词的视频数（条，对数）', nameLocation: 'middle', nameGap: 30,
        nameTextStyle: { color: LABEL, fontSize: 11.5 },
      }),
      yAxis: valAxis({
        type: 'log', name: '提升度', nameLocation: 'middle', nameGap: 44,
        nameTextStyle: { color: LABEL, fontSize: 11.5 },
        axisLabel: { color: LABEL, fontSize: 11.5, fontFamily: NUM, formatter: (v) => v + '×' },
      }),
      series: [
        {
          name: `提升 ≥ 1（${up.length} 词）`, type: 'scatter',
          data: up.map((d) => ({ name: d.w, value: [d.n, d.lift, d.med] })),
          symbolSize: 8,
          itemStyle: { color: C.mint, opacity: 0.85, shadowBlur: 14, shadowColor: 'rgba(42,167,155,.5)' },
          label: {
            show: true, position: 'top', distance: 7, color: '#3f607e', fontSize: 11, fontFamily: FONT,
            backgroundColor: 'rgba(255,255,255,.85)', padding: [1, 4], borderRadius: 3,
            formatter: (p) => (topUp.has(p.name) || p.name === picked ? p.name : ''),
          },
          labelLayout: { hideOverlap: true },
          markPoint: mark ? {
            symbol: 'circle', symbolSize: 18, silent: true,
            itemStyle: { color: 'rgba(192,133,82,.2)', borderColor: C.human, borderWidth: 1 },
            label: { show: false }, data: [{ coord: [mark.n, mark.lift] }],
          } : { data: [] },
        },
        {
          name: `提升 < 1（${dn.length} 词）`, type: 'scatter',
          data: dn.map((d) => ({ name: d.w, value: [d.n, d.lift, d.med] })),
          symbolSize: 7,
          itemStyle: { color: '#91a8bb', opacity: 0.7 },
          label: {
            show: true, position: 'right', distance: 5, color: '#7b95ab', fontSize: 11, fontFamily: FONT,
            formatter: (p) => (p.value[1] <= 0.35 && p.value[0] >= 120 ? p.name : ''),
          },
          labelLayout: { hideOverlap: true },
        },
      ],
    }));
  }

  /* ------------------------------------------------------------------ 3-5 */
  function interaction(el, groups) {
    const keys = ['点赞', '弹幕', '评论', '收藏'];
    const colors = [C.human, C.ai, C.mint, C.rose];
    mount(el, Object.assign({}, base, {
      grid: { left: 10, right: 78, top: 20, bottom: 8, containLabel: true },
      legend: legendBox({ data: keys }),
      tooltip: Object.assign({}, tip, {
        trigger: 'axis',
        formatter: (ps) => `<b style="color:#14507e">${ps[0].name}</b><br>` +
          ps.map((p) => `${p.marker}${p.seriesName} <b>${p.value.toFixed(1)}%</b>`).join('<br>'),
      }),
      xAxis: valAxis({ max: 100, axisLabel: { color: LABEL, fontSize: 12, fontFamily: NUM, formatter: '{value}%' } }),
      yAxis: catAxis(groups.map((g) => g.name), {
        axisLine: { show: false }, axisLabel: { color: '#3d5f7f', fontSize: 12.5, fontFamily: FONT },
      }),
      series: keys.map((k, i) => ({
        name: k, type: 'bar', stack: 'x', barWidth: 26,
        data: groups.map((g) => +(g.share[i] * 100).toFixed(1)),
        itemStyle: { color: colors[i], opacity: 0.9, borderColor: '#ffffff', borderWidth: 1 },
        label: { show: true, color: '#ffffff', fontSize: 11.5, fontFamily: NUM, textBorderColor: 'rgba(24,52,78,.35)', textBorderWidth: 2, formatter: (p) => (p.value >= 6 ? p.value + '%' : '') },
      })),
    }));
  }

  /* ------------------------------------------------------------------ 4-1 */
  function pca(el, pts, clusters, onPick) {
    const byC = clusters.map((c) => ({
      name: c.name,
      type: 'scatter',
      data: pts.filter((p) => p.cl === c.id).map((p) => ({
        value: [p.px, p.py, p.p, p.idx], name: p.t, bvid: p.b,
      })),
      symbolSize: (v) => Math.max(2.2, Math.min(9, Math.log10(v[2] + 1) * 1.35)),
      itemStyle: { color: [C.ai, C.human, C.mint, C.rose][c.id % 4], opacity: 0.5 },
      progressive: 1200, progressiveThreshold: 2500, clip: true,
      emphasis: { itemStyle: { opacity: 1, shadowBlur: 12 } },
    }));
    mount(el, Object.assign({}, base, {
      /* 左侧要留出竖排 PC2：containLabel 只算刻度宽度，不算轴名，left 8 时 PC2 直接被推出画布。
         右侧 176 给四行图例，并给 series 加 clip，散点不会画到图例底下。 */
      grid: { left: 34, right: 176, top: 16, bottom: 38, containLabel: true },
      legend: legendBox({ data: byC.map((d) => d.name), itemGap: 9, right: 4, textStyle: { color: '#456785', fontSize: 12, fontFamily: FONT } }),
      tooltip: Object.assign({}, tip, {
        formatter: (p) => `<div style="max-width:220px"><b style="color:#14507e">${p.name || '—'}</b><br>
          播放 <b>${fmt(p.value[2])}</b>次</div>`,
      }),
      xAxis: valAxis({
        name: 'PC1（33.4%）', nameLocation: 'middle', nameGap: 26,
        nameTextStyle: { color: LABEL, fontSize: 11.5 },
        splitLine: { lineStyle: { color: GRID, type: 'dashed' } },
      }),
      yAxis: valAxis({
        name: 'PC2（24.2%）', nameLocation: 'middle', nameGap: 40,
        nameTextStyle: { color: LABEL, fontSize: 11.5 },
        splitLine: { lineStyle: { color: GRID, type: 'dashed' } },
      }),
      series: byC,
    }));
    const ch = el.__chart;
    ch.off('click');
    ch.on('click', (p) => onPick && onPick(p.data));
  }

  /* ------------------------------------------------------------------ 4-2 */
  function profileHeat(el, clusters, dims) {
    const data = [];
    clusters.forEach((c, ci) => c.z.forEach((z, di) => data.push([ci, di, z])));
    mount(el, Object.assign({}, base, {
      grid: { left: 78, right: 70, top: 26, bottom: 72 },
      tooltip: Object.assign({}, tip, {
        formatter: (p) => {
          const c = clusters[p.value[0]];
          return `<b style="color:#14507e">${c.name}</b><br>${dims[p.value[1]]}<br>标准化偏差 <b>${p.value[2] > 0 ? '+' : ''}${p.value[2].toFixed(2)}</b>`;
        },
      }),
      xAxis: catAxis(clusters.map((c) => c.name.replace(/·/g, '\n')), {
        axisLabel: { color: '#3d5f7f', fontSize: 11, fontFamily: FONT, interval: 0, lineHeight: 14 },
      }),
      yAxis: catAxis(dims, {
        axisLine: { show: false },
        axisLabel: { color: '#54748f', fontSize: 12, fontFamily: FONT },
      }),
      visualMap: {
        min: -1.6, max: 1.6, calculable: false, orient: 'vertical', right: 2, top: 'middle',
        itemWidth: 8, itemHeight: 90, text: ['高', '低'],
        textStyle: { color: '#7b95ab', fontSize: 11 },
        inRange: { color: ['#2f6fa8', '#a8cde8', '#f6fbff', '#e7c3a0', '#c08552'] },
      },
      series: [{
        type: 'heatmap', data,
        itemStyle: { borderColor: '#ffffff', borderWidth: 1.5, borderRadius: 3 },
        label: {
          show: true, fontSize: 11.5, fontFamily: NUM,
          formatter: (p) => {
            const v = (p.value[2] > 0 ? '+' : '') + p.value[2].toFixed(1);
            return '{' + (Math.abs(p.value[2]) > 0.85 ? 'hi' : 'lo') + '|' + v + '}';
          },
          rich: {
            hi: { color: '#ffffff', fontSize: 11.5, fontFamily: NUM, fontWeight: 600 },
            lo: { color: '#24506f', fontSize: 11.5, fontFamily: NUM },
          },
        },
      }],
    }));
  }

  /* ------------------------------------------------------------------ 4-3 */
  function graph(el, g) {
    const isAI = (s) => /ai|aigc|漫剧|生成|comfyui|即梦/i.test(s);
    mount(el, Object.assign({}, base, {
      tooltip: Object.assign({}, tip, {
        formatter: (p) => (p.dataType === 'edge'
          ? `共现 <b>${p.data.value}</b> 次`
          : `<b style="color:#14507e">${p.name}</b><br>${p.value} 条内容带此标签`),
      }),
      series: [{
        type: 'graph', layout: 'force', roam: true, draggable: true,
        force: { repulsion: 170, edgeLength: [50, 130], gravity: 0.09, friction: 0.18, layoutAnimation: false },
        data: g.nodes.map((n) => ({
          name: n.id, value: n.n,
          symbolSize: Math.max(7, Math.min(30, 5 + Math.sqrt(n.n) * 0.55)),
          itemStyle: { color: isAI(n.id) ? C.ai : C.human, opacity: 0.85, shadowBlur: 14, shadowColor: 'rgba(30,90,150,.35)' },
          /* 只给主要标签常显文字，长尾节点的名字挪进 hover，否则整张图全是字 */
          label: { show: n.n >= 45 },
        })),
        links: g.links.map((l) => ({
          source: l.s, target: l.t, value: l.v,
          lineStyle: { width: Math.min(3, 0.4 + l.v / 90), color: 'rgba(58,110,165,.24)', curveness: 0.12 },
        })),
        label: { show: true, position: 'right', color: '#3d5f7f', fontSize: 11, fontFamily: FONT },
        labelLayout: { hideOverlap: true },
        emphasis: { focus: 'adjacency', lineStyle: { color: 'rgba(192,133,82,.55)' } },
      }],
    }));
  }

  window.CH = { catBar, donut, hist, monthTrend, aiArea, quadrant, radar, heat, durationBox, lorenz, pareto, cloud, lift, interaction, pca, profileHeat, graph, C, fmt, pct, legendBox };
})();
