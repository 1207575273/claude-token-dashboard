import { writeFile } from 'node:fs/promises';
import { formatDurationMs } from './aggregator.mjs';

function fmtNum(n) {
  if (n === null || n === undefined) return '-';
  return Number(n).toLocaleString('zh-CN');
}

function fmtShort(n) {
  if (!Number.isFinite(n)) return '-';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(2) + 'K';
  return String(n);
}

/**
 * 把聚合结果打到终端,简明摘要。
 */
export function renderTerminal(agg) {
  const lines = [];
  const div = '='.repeat(64);
  const sub = '-'.repeat(64);

  lines.push(div);
  lines.push('  Claude Token 大盘 - 终端摘要');
  lines.push(`  生成时间: ${agg.generatedAt}`);
  lines.push(div);

  lines.push('[总览]');
  lines.push(`  会话总数        : ${fmtNum(agg.totalSessions)}`);
  lines.push(`  会话总耗时      : ${agg.totalSessionDurationLabel}`);
  lines.push(`  时间跨度        : ${agg.span.firstTs ?? '-'}  ->  ${agg.span.lastTs ?? '-'}  (${agg.span.spanLabel})`);
  lines.push(sub);
  lines.push('[Token 总量]');
  lines.push(`  输入 (input)            : ${fmtNum(agg.overall.input)}`);
  lines.push(`  输出 (output)           : ${fmtNum(agg.overall.output)}`);
  lines.push(`  缓存读 (cache-read)     : ${fmtNum(agg.overall.cacheRead)}`);
  lines.push(`  缓存写 (cache-write)    : ${fmtNum(agg.overall.cacheWrite)}`);
  lines.push(`  合计 (total)            : ${fmtNum(agg.overall.total)}`);
  lines.push(`  Assistant 消息数        : ${fmtNum(agg.overall.count)}`);

  lines.push(sub);
  lines.push('[按模型]');
  for (const m of agg.byModel) {
    lines.push(`  ${m.key.padEnd(28)}  total=${fmtShort(m.total).padStart(8)}  in=${fmtShort(m.input).padStart(8)}  out=${fmtShort(m.output).padStart(8)}  cR=${fmtShort(m.cacheRead).padStart(8)}  cW=${fmtShort(m.cacheWrite).padStart(8)}`);
  }

  lines.push(sub);
  lines.push('[主会话 vs 子代理]');
  for (const a of agg.byAgent) {
    const label = a.key === 'subagent' ? '子代理(subagent)' : '主会话(main)';
    lines.push(`  ${label.padEnd(22)}  total=${fmtShort(a.total).padStart(8)}  消息=${fmtNum(a.count)}`);
  }

  lines.push(sub);
  lines.push('[近 14 天]');
  const recentDays = agg.byDay.slice(-14);
  for (const d of recentDays) {
    lines.push(`  ${d.key}  total=${fmtShort(d.total).padStart(8)}  in=${fmtShort(d.input).padStart(7)}  out=${fmtShort(d.output).padStart(7)}  cR=${fmtShort(d.cacheRead).padStart(7)}  cW=${fmtShort(d.cacheWrite).padStart(7)}`);
  }

  lines.push(sub);
  lines.push('[Top 10 会话 (按 token 总量)]');
  for (const s of agg.sessions.slice(0, 10)) {
    const projShort = (s.projectName ?? '').slice(-40);
    lines.push(`  ${s.sessionId.slice(0, 8)}  ${fmtShort(s.total).padStart(8)}  耗时 ${s.durationLabel.padEnd(8)}  ${projShort}`);
  }

  lines.push(div);
  return lines.join('\n');
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildHtml(agg) {
  // 注入数据为 JSON, 注意 </script> 转义
  const dataJson = JSON.stringify(agg).replace(/<\/script/gi, '<\\/script');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Claude Token 大盘</title>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script>
<style>
  :root {
    --bg: #0f1419;
    --panel: #1a212c;
    --panel-2: #232b38;
    --border: #2c3543;
    --text: #e4e7eb;
    --muted: #8b94a3;
    --accent: #4f8cff;
    --c-input: #4f8cff;
    --c-output: #34d399;
    --c-cache-r: #f59e0b;
    --c-cache-w: #ec4899;
    --c-total: #a78bfa;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, "Segoe UI", system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
    background: var(--bg);
    color: var(--text);
    font-size: 14px;
    line-height: 1.55;
  }
  header {
    padding: 28px 36px 18px;
    border-bottom: 1px solid var(--border);
  }
  header h1 {
    margin: 0 0 6px;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  header .sub { color: var(--muted); font-size: 12px; }
  main {
    padding: 24px 36px 56px;
    max-width: 1400px;
    margin: 0 auto;
  }
  section { margin-bottom: 32px; }
  h2 {
    font-size: 14px;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    margin: 0 0 12px;
    font-weight: 500;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 12px;
  }
  .kpi {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 14px 16px;
  }
  .kpi .label { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
  .kpi .value { font-size: 22px; font-weight: 600; margin-top: 4px; font-variant-numeric: tabular-nums; }
  .kpi .sub { font-size: 11px; color: var(--muted); margin-top: 2px; }
  .kpi.input .value { color: var(--c-input); }
  .kpi.output .value { color: var(--c-output); }
  .kpi.cache-r .value { color: var(--c-cache-r); }
  .kpi.cache-w .value { color: var(--c-cache-w); }
  .kpi.total .value { color: var(--c-total); }

  .chart-card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 18px;
  }
  .chart-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }
  @media (max-width: 980px) {
    .chart-row { grid-template-columns: 1fr; }
  }
  .controls {
    display: flex;
    gap: 8px;
    margin-bottom: 12px;
    flex-wrap: wrap;
  }
  .controls button {
    background: var(--panel-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px 12px;
    cursor: pointer;
    font-size: 12px;
  }
  .controls button.active {
    background: var(--accent);
    border-color: var(--accent);
    color: white;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    overflow: hidden;
  }
  th, td {
    padding: 8px 12px;
    text-align: left;
    border-bottom: 1px solid var(--border);
  }
  th {
    background: var(--panel-2);
    color: var(--muted);
    font-weight: 500;
    cursor: pointer;
    user-select: none;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  th:hover { color: var(--text); }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  tr:last-child td { border-bottom: none; }
  tr:hover td { background: rgba(79, 140, 255, 0.06); }
  .session-table-wrap { max-height: 520px; overflow-y: auto; border-radius: 8px; }
  .pill {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--panel-2);
    color: var(--muted);
    font-size: 10px;
    margin-right: 4px;
  }
  .filter-input {
    background: var(--panel-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px 10px;
    font-size: 12px;
    width: 240px;
  }
  canvas { max-height: 360px; }
  tr.session-row { cursor: pointer; }
  tr.session-row:hover td { background: rgba(79, 140, 255, 0.1); }
  .modal-backdrop {
    position: fixed; inset: 0;
    background: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(2px);
    display: none;
    align-items: center;
    justify-content: center;
    z-index: 100;
  }
  .modal-backdrop.show { display: flex; }
  .modal {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    width: min(1100px, 95vw);
    max-height: 90vh;
    overflow-y: auto;
    padding: 24px 28px;
  }
  .modal-header {
    display: flex; justify-content: space-between; align-items: flex-start;
    margin-bottom: 18px;
    gap: 12px;
  }
  .modal-header h3 {
    margin: 0 0 6px;
    font-size: 16px;
    font-weight: 600;
    font-family: ui-monospace, "SF Mono", Consolas, monospace;
  }
  .modal-header .meta { color: var(--muted); font-size: 12px; line-height: 1.7; }
  .modal-close {
    background: var(--panel-2); color: var(--text);
    border: 1px solid var(--border); border-radius: 6px;
    width: 30px; height: 30px;
    cursor: pointer; font-size: 18px; line-height: 1;
    flex-shrink: 0;
  }
  .modal-close:hover { background: var(--border); }
  .modal-kpis {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 8px;
    margin-bottom: 18px;
  }
  .modal-kpis .kpi { padding: 10px 12px; }
  .modal-kpis .value { font-size: 16px; }
  .modal-tabs {
    display: flex; gap: 4px; margin-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }
  .modal-tab {
    background: transparent; border: none;
    color: var(--muted); padding: 8px 14px;
    font-size: 12px; cursor: pointer;
    border-bottom: 2px solid transparent;
  }
  .modal-tab.active { color: var(--text); border-bottom-color: var(--accent); }
  select.filter-input { cursor: pointer; }
  .sort-ind { color: var(--accent); margin-left: 2px; font-size: 10px; }
</style>
</head>
<body>
<header>
  <h1>Claude Token 大盘</h1>
  <div class="sub">生成时间 <span id="gen-at"></span> | 时间跨度 <span id="span-label"></span></div>
</header>
<main>

<section>
  <h2>总览</h2>
  <div class="kpi-grid">
    <div class="kpi input"><div class="label">输入 token</div><div class="value" id="kpi-input">-</div><div class="sub" id="kpi-input-sub"></div></div>
    <div class="kpi output"><div class="label">输出 token</div><div class="value" id="kpi-output">-</div><div class="sub" id="kpi-output-sub"></div></div>
    <div class="kpi cache-r"><div class="label">缓存读 token</div><div class="value" id="kpi-cache-r">-</div><div class="sub" id="kpi-cache-r-sub"></div></div>
    <div class="kpi cache-w"><div class="label">缓存写 token</div><div class="value" id="kpi-cache-w">-</div><div class="sub" id="kpi-cache-w-sub"></div></div>
    <div class="kpi total"><div class="label">合计 token</div><div class="value" id="kpi-total">-</div><div class="sub" id="kpi-total-sub"></div></div>
    <div class="kpi"><div class="label">会话数</div><div class="value" id="kpi-sessions">-</div></div>
    <div class="kpi"><div class="label">会话总耗时</div><div class="value" id="kpi-duration">-</div><div class="sub">各会话首末时间差之和</div></div>
    <div class="kpi"><div class="label">Assistant 消息</div><div class="value" id="kpi-msgs">-</div></div>
  </div>
</section>

<section>
  <h2>Token 趋势 (4 维)</h2>
  <div class="chart-card">
    <div class="controls">
      <button data-range="day" class="active" data-target="trend">日</button>
      <button data-range="week" data-target="trend">周</button>
      <button data-range="month" data-target="trend">月</button>
    </div>
    <canvas id="trend-chart"></canvas>
  </div>
</section>

<section>
  <h2>Token 合计趋势 (4 维之和)</h2>
  <div class="chart-card">
    <div class="controls">
      <button data-range="day" class="active" data-target="total">日</button>
      <button data-range="week" data-target="total">周</button>
      <button data-range="month" data-target="total">月</button>
    </div>
    <canvas id="total-chart"></canvas>
  </div>
</section>

<section class="chart-row">
  <div class="chart-card">
    <h2 style="margin-top:0">按模型分布</h2>
    <canvas id="model-chart"></canvas>
  </div>
  <div class="chart-card">
    <h2 style="margin-top:0">主会话 vs 子代理</h2>
    <canvas id="agent-chart"></canvas>
  </div>
</section>

<section>
  <h2>按项目分布 Top 15</h2>
  <div class="chart-card">
    <canvas id="project-chart"></canvas>
  </div>
</section>

<section>
  <h2>会话明细 (点击行查看详情)</h2>
  <div class="controls" style="margin-bottom:8px;">
    <select id="project-filter" class="filter-input"><option value="">全部项目</option></select>
    <input id="session-filter" class="filter-input" placeholder="按会话 ID / 项目路径筛选..." />
    <button data-quick-sort="firstTs:-1" class="active">最新优先</button>
    <button data-quick-sort="firstTs:1">最早优先</button>
    <button data-quick-sort="total:-1">Token 多 → 少</button>
    <button data-quick-sort="durationMs:-1">耗时长 → 短</button>
    <button id="clear-filter">清除筛选</button>
  </div>
  <div class="controls">
    <span style="color:var(--muted); font-size:12px;">共 <span id="session-count"></span> 条 | 当前项目 <span id="current-project">全部</span> | 点击表头也可排序</span>
  </div>
  <div class="session-table-wrap">
    <table id="session-table">
      <thead>
        <tr>
          <th data-sort="sessionId">会话 ID <span class="sort-ind"></span></th>
          <th data-sort="projectName">项目 <span class="sort-ind"></span></th>
          <th data-sort="firstTs">开始 <span class="sort-ind"></span></th>
          <th data-sort="durationMs" class="num">持续 <span class="sort-ind"></span></th>
          <th data-sort="input" class="num">输入 <span class="sort-ind"></span></th>
          <th data-sort="output" class="num">输出 <span class="sort-ind"></span></th>
          <th data-sort="cacheRead" class="num">缓存读 <span class="sort-ind"></span></th>
          <th data-sort="cacheWrite" class="num">缓存写 <span class="sort-ind"></span></th>
          <th data-sort="total" class="num">合计 <span class="sort-ind"></span></th>
          <th data-sort="subAgentRatio" class="num">子代理% <span class="sort-ind"></span></th>
        </tr>
      </thead>
      <tbody id="session-tbody"></tbody>
    </table>
  </div>
</section>

</main>

<div class="modal-backdrop" id="session-modal">
  <div class="modal" role="dialog" aria-modal="true">
    <div class="modal-header">
      <div>
        <h3 id="modal-session-id"></h3>
        <div class="meta" id="modal-meta"></div>
      </div>
      <button class="modal-close" id="modal-close" aria-label="关闭">&times;</button>
    </div>
    <div class="modal-kpis">
      <div class="kpi input"><div class="label">输入</div><div class="value" id="modal-input"></div></div>
      <div class="kpi output"><div class="label">输出</div><div class="value" id="modal-output"></div></div>
      <div class="kpi cache-r"><div class="label">缓存读</div><div class="value" id="modal-cache-r"></div></div>
      <div class="kpi cache-w"><div class="label">缓存写</div><div class="value" id="modal-cache-w"></div></div>
      <div class="kpi total"><div class="label">合计</div><div class="value" id="modal-total"></div></div>
    </div>
    <div class="modal-tabs">
      <button class="modal-tab active" data-tab="cumulative">累积趋势</button>
      <button class="modal-tab" data-tab="per-message">每条消息</button>
      <button class="modal-tab" data-tab="sum">合计单线</button>
    </div>
    <canvas id="modal-chart"></canvas>
  </div>
</div>

<script id="dashboard-data" type="application/json">${dataJson}</script>
<script>
(function () {
  const DATA = JSON.parse(document.getElementById('dashboard-data').textContent);

  Chart.defaults.color = '#8b94a3';
  Chart.defaults.borderColor = '#2c3543';
  Chart.defaults.font.family = 'inherit';

  function fmtShort(n) {
    if (n === null || n === undefined || !isFinite(n)) return '-';
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(2) + 'K';
    return String(n);
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('zh-CN');
  }

  function fmtDuration(ms) {
    if (!isFinite(ms) || ms < 0) return '0s';
    const sec = Math.floor(ms / 1000);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const parts = [];
    if (h) parts.push(h + 'h');
    if (m) parts.push(m + 'm');
    parts.push(s + 's');
    return parts.join('');
  }

  // 顶部 KPI
  document.getElementById('gen-at').textContent = DATA.generatedAt;
  document.getElementById('span-label').textContent = (DATA.span.firstTs ?? '-') + ' → ' + (DATA.span.lastTs ?? '-') + ' (' + DATA.span.spanLabel + ')';
  document.getElementById('kpi-input').textContent = fmtNum(DATA.overall.input);
  document.getElementById('kpi-input-sub').textContent = fmtShort(DATA.overall.input);
  document.getElementById('kpi-output').textContent = fmtNum(DATA.overall.output);
  document.getElementById('kpi-output-sub').textContent = fmtShort(DATA.overall.output);
  document.getElementById('kpi-cache-r').textContent = fmtNum(DATA.overall.cacheRead);
  document.getElementById('kpi-cache-r-sub').textContent = fmtShort(DATA.overall.cacheRead);
  document.getElementById('kpi-cache-w').textContent = fmtNum(DATA.overall.cacheWrite);
  document.getElementById('kpi-cache-w-sub').textContent = fmtShort(DATA.overall.cacheWrite);
  document.getElementById('kpi-total').textContent = fmtNum(DATA.overall.total);
  document.getElementById('kpi-total-sub').textContent = fmtShort(DATA.overall.total);
  document.getElementById('kpi-sessions').textContent = fmtNum(DATA.totalSessions);
  document.getElementById('kpi-duration').textContent = DATA.totalSessionDurationLabel;
  document.getElementById('kpi-msgs').textContent = fmtNum(DATA.overall.count);

  // 趋势图
  const COLORS = {
    input: '#4f8cff',
    output: '#34d399',
    cacheRead: '#f59e0b',
    cacheWrite: '#ec4899',
    total: '#a78bfa',
  };

  function buildTrendDatasets(series) {
    const labels = series.map(p => p.key);
    return {
      labels,
      datasets: [
        { label: '输入',   data: series.map(p => p.input),      borderColor: COLORS.input,      backgroundColor: COLORS.input + '33',      tension: 0.25 },
        { label: '输出',   data: series.map(p => p.output),     borderColor: COLORS.output,     backgroundColor: COLORS.output + '33',     tension: 0.25 },
        { label: '缓存读', data: series.map(p => p.cacheRead),  borderColor: COLORS.cacheRead,  backgroundColor: COLORS.cacheRead + '33',  tension: 0.25 },
        { label: '缓存写', data: series.map(p => p.cacheWrite), borderColor: COLORS.cacheWrite, backgroundColor: COLORS.cacheWrite + '33', tension: 0.25 },
        { label: '合计',   data: series.map(p => p.total),      borderColor: COLORS.total,      backgroundColor: COLORS.total + '33',      tension: 0.25, borderDash: [4, 4] },
      ],
    };
  }

  const trendCtx = document.getElementById('trend-chart');
  const trendChart = new Chart(trendCtx, {
    type: 'line',
    data: buildTrendDatasets(DATA.byDay),
    options: {
      responsive: true,
      interaction: { mode: 'index', intersect: false },
      scales: {
        y: { ticks: { callback: v => fmtShort(v) } },
        x: { ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 14 } },
      },
      plugins: {
        legend: { position: 'top' },
        tooltip: { callbacks: { label: ctx => ctx.dataset.label + ': ' + fmtNum(ctx.parsed.y) } },
      },
    },
  });

  // 合计单线图(4 维之和)
  function buildTotalDataset(series) {
    return {
      labels: series.map(p => p.key),
      datasets: [{
        label: '合计 token',
        data: series.map(p => p.total),
        borderColor: COLORS.total,
        backgroundColor: COLORS.total + '33',
        fill: true,
        tension: 0.25,
        pointRadius: 3,
        pointHoverRadius: 5,
        borderWidth: 2.5,
      }],
    };
  }

  const totalChart = new Chart(document.getElementById('total-chart'), {
    type: 'line',
    data: buildTotalDataset(DATA.byDay),
    options: {
      responsive: true,
      interaction: { mode: 'index', intersect: false },
      scales: {
        y: { ticks: { callback: v => fmtShort(v) }, beginAtZero: true },
        x: { ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 14 } },
      },
      plugins: {
        legend: { position: 'top' },
        tooltip: { callbacks: { label: ctx => '合计: ' + fmtNum(ctx.parsed.y) } },
      },
    },
  });

  // 时间范围切换 (作用于趋势图 + 合计图)
  function applyRange(target, range) {
    const series = range === 'day' ? DATA.byDay : range === 'week' ? DATA.byWeek : DATA.byMonth;
    if (target === 'trend') {
      const next = buildTrendDatasets(series);
      trendChart.data.labels = next.labels;
      trendChart.data.datasets.forEach((ds, i) => { ds.data = next.datasets[i].data; });
      trendChart.update();
    } else if (target === 'total') {
      const next = buildTotalDataset(series);
      totalChart.data.labels = next.labels;
      totalChart.data.datasets[0].data = next.datasets[0].data;
      totalChart.update();
    }
  }
  document.querySelectorAll('.controls button[data-range]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.target;
      document.querySelectorAll('.controls button[data-target="' + target + '"]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      applyRange(target, btn.dataset.range);
    });
  });

  // 按模型
  new Chart(document.getElementById('model-chart'), {
    type: 'bar',
    data: {
      labels: DATA.byModel.map(m => m.key),
      datasets: [
        { label: '输入',   data: DATA.byModel.map(m => m.input),      backgroundColor: COLORS.input },
        { label: '输出',   data: DATA.byModel.map(m => m.output),     backgroundColor: COLORS.output },
        { label: '缓存读', data: DATA.byModel.map(m => m.cacheRead),  backgroundColor: COLORS.cacheRead },
        { label: '缓存写', data: DATA.byModel.map(m => m.cacheWrite), backgroundColor: COLORS.cacheWrite },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      scales: {
        x: { stacked: true, ticks: { callback: v => fmtShort(v) } },
        y: { stacked: true },
      },
      plugins: { tooltip: { callbacks: { label: ctx => ctx.dataset.label + ': ' + fmtNum(ctx.parsed.x) } } },
    },
  });

  // 主 vs 子
  new Chart(document.getElementById('agent-chart'), {
    type: 'doughnut',
    data: {
      labels: DATA.byAgent.map(a => a.key === 'subagent' ? '子代理' : '主会话'),
      datasets: [{
        data: DATA.byAgent.map(a => a.total),
        backgroundColor: [COLORS.total, COLORS.cacheRead],
        borderColor: '#1a212c',
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      plugins: {
        tooltip: { callbacks: { label: ctx => ctx.label + ': ' + fmtNum(ctx.parsed) } },
      },
    },
  });

  // 项目分布 (点击条形 → 联动会话表格筛选)
  const topProjects = DATA.byProject.slice(0, 15);
  const projectKeys = topProjects.map(p => String(p.key));
  const projectChart = new Chart(document.getElementById('project-chart'), {
    type: 'bar',
    data: {
      labels: projectKeys.map(s => s.length > 50 ? '...' + s.slice(-47) : s),
      datasets: [{
        label: '合计 token',
        data: topProjects.map(p => p.total),
        backgroundColor: COLORS.input,
      }],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      scales: { x: { ticks: { callback: v => fmtShort(v) } } },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => fmtNum(ctx.parsed.x) + ' tokens (点击筛选该项目会话)' } },
      },
      onClick: (_evt, elements) => {
        if (!elements.length) return;
        const idx = elements[0].index;
        const projKey = projectKeys[idx];
        document.getElementById('project-filter').value = projKey;
        projectFilter = projKey;
        renderTable();
        document.getElementById('session-table').scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
    },
  });

  // 会话表格
  const tbody = document.getElementById('session-tbody');
  const sessions = DATA.sessions.map(s => ({
    ...s,
    subAgentRatio: s.total > 0 ? (s.subAgentTokens.total / s.total) : 0,
  }));
  let sortKey = 'firstTs';       // 默认按开始时间
  let sortDir = -1;              // 默认倒序: 最新在最上
  let filterText = '';
  let projectFilter = '';        // 项目下拉筛选

  // 填充项目下拉(按 token 总量倒序)
  const projectSel = document.getElementById('project-filter');
  DATA.byProject.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.key;
    const label = String(p.key).length > 60 ? '...' + String(p.key).slice(-57) : p.key;
    opt.textContent = label + '  (' + fmtShort(p.total) + ')';
    projectSel.appendChild(opt);
  });

  function updateSortIndicators() {
    document.querySelectorAll('#session-table th[data-sort]').forEach(th => {
      const ind = th.querySelector('.sort-ind');
      if (!ind) return;
      ind.textContent = (th.dataset.sort === sortKey) ? (sortDir === -1 ? '▼' : '▲') : '';
    });
  }

  function renderTable() {
    const filtered = sessions.filter(s => {
      if (projectFilter && (s.projectName ?? '') !== projectFilter) return false;
      if (!filterText) return true;
      const t = filterText.toLowerCase();
      return s.sessionId.toLowerCase().includes(t) || (s.projectName ?? '').toLowerCase().includes(t);
    });
    filtered.sort((a, b) => {
      const va = a[sortKey];
      const vb = b[sortKey];
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * sortDir;
      return String(va ?? '').localeCompare(String(vb ?? '')) * sortDir;
    });
    document.getElementById('session-count').textContent = filtered.length;
    document.getElementById('current-project').textContent = projectFilter
      ? (projectFilter.length > 60 ? '...' + projectFilter.slice(-57) : projectFilter)
      : '全部';
    updateSortIndicators();
    tbody.innerHTML = filtered.slice(0, 500).map(s => {
      const proj = s.projectName ? String(s.projectName) : '-';
      const projShort = proj.length > 50 ? '...' + proj.slice(-47) : proj;
      const ratio = (s.subAgentRatio * 100).toFixed(1) + '%';
      return '<tr class="session-row" data-session-id="' + s.sessionId + '">' +
        '<td title="' + s.sessionId + '">' + s.sessionId.slice(0, 8) + '</td>' +
        '<td title="' + proj + '">' + projShort + '</td>' +
        '<td>' + (s.firstTs ?? '-').replace('T', ' ').slice(0, 19) + '</td>' +
        '<td class="num">' + s.durationLabel + '</td>' +
        '<td class="num">' + fmtNum(s.input) + '</td>' +
        '<td class="num">' + fmtNum(s.output) + '</td>' +
        '<td class="num">' + fmtNum(s.cacheRead) + '</td>' +
        '<td class="num">' + fmtNum(s.cacheWrite) + '</td>' +
        '<td class="num"><b>' + fmtNum(s.total) + '</b></td>' +
        '<td class="num">' + ratio + '</td>' +
      '</tr>';
    }).join('');

    tbody.querySelectorAll('tr.session-row').forEach(row => {
      row.addEventListener('click', () => openSessionModal(row.dataset.sessionId));
    });
  }

  // 会话详情 modal
  const sessionMap = new Map(sessions.map(s => [s.sessionId, s]));
  const modal = document.getElementById('session-modal');
  let modalChart = null;
  let modalCurrentSession = null;
  let modalCurrentTab = 'cumulative';

  function buildModalDataset(session, tab) {
    const tl = session.timeline ?? [];
    if (tl.length === 0) {
      return { labels: [], datasets: [] };
    }
    const labels = tl.map(p => p.t.replace('T', ' ').slice(0, 19));

    if (tab === 'per-message') {
      // 每条消息的 4 维 token 散点折线
      return {
        labels,
        datasets: [
          { label: '输入',   data: tl.map(p => p.input),      borderColor: COLORS.input,      backgroundColor: COLORS.input + '22',      tension: 0.2, pointRadius: 2 },
          { label: '输出',   data: tl.map(p => p.output),     borderColor: COLORS.output,     backgroundColor: COLORS.output + '22',     tension: 0.2, pointRadius: 2 },
          { label: '缓存读', data: tl.map(p => p.cacheRead),  borderColor: COLORS.cacheRead,  backgroundColor: COLORS.cacheRead + '22',  tension: 0.2, pointRadius: 2 },
          { label: '缓存写', data: tl.map(p => p.cacheWrite), borderColor: COLORS.cacheWrite, backgroundColor: COLORS.cacheWrite + '22', tension: 0.2, pointRadius: 2 },
        ],
      };
    }

    if (tab === 'sum') {
      // 单线: 每条消息的合计 token (4 维之和)
      return {
        labels,
        datasets: [{
          label: '合计 token',
          data: tl.map(p => p.total),
          borderColor: COLORS.total,
          backgroundColor: COLORS.total + '33',
          fill: true,
          tension: 0.2,
          pointRadius: 2,
          borderWidth: 2.5,
        }],
      };
    }

    // cumulative: 累积 4 维
    let aIn = 0, aOut = 0, aCr = 0, aCw = 0;
    const accIn = [], accOut = [], accCr = [], accCw = [], accTotal = [];
    for (const p of tl) {
      aIn += p.input;  aOut += p.output;  aCr += p.cacheRead;  aCw += p.cacheWrite;
      accIn.push(aIn); accOut.push(aOut); accCr.push(aCr); accCw.push(aCw);
      accTotal.push(aIn + aOut + aCr + aCw);
    }
    return {
      labels,
      datasets: [
        { label: '输入',   data: accIn,    borderColor: COLORS.input,      backgroundColor: COLORS.input + '22',      tension: 0.2, pointRadius: 1 },
        { label: '输出',   data: accOut,   borderColor: COLORS.output,     backgroundColor: COLORS.output + '22',     tension: 0.2, pointRadius: 1 },
        { label: '缓存读', data: accCr,    borderColor: COLORS.cacheRead,  backgroundColor: COLORS.cacheRead + '22',  tension: 0.2, pointRadius: 1 },
        { label: '缓存写', data: accCw,    borderColor: COLORS.cacheWrite, backgroundColor: COLORS.cacheWrite + '22', tension: 0.2, pointRadius: 1 },
        { label: '合计',   data: accTotal, borderColor: COLORS.total,      backgroundColor: 'transparent',            tension: 0.2, pointRadius: 1, borderDash: [4, 4], borderWidth: 2 },
      ],
    };
  }

  function renderModalChart() {
    if (!modalCurrentSession) return;
    const data = buildModalDataset(modalCurrentSession, modalCurrentTab);
    if (modalChart) modalChart.destroy();
    modalChart = new Chart(document.getElementById('modal-chart'), {
      type: 'line',
      data,
      options: {
        responsive: true,
        interaction: { mode: 'index', intersect: false },
        scales: {
          y: { ticks: { callback: v => fmtShort(v) }, beginAtZero: true },
          x: { ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } },
        },
        plugins: {
          legend: { position: 'top' },
          tooltip: { callbacks: { label: ctx => ctx.dataset.label + ': ' + fmtNum(ctx.parsed.y) } },
        },
      },
    });
  }

  function openSessionModal(sessionId) {
    const s = sessionMap.get(sessionId);
    if (!s) return;
    modalCurrentSession = s;
    modalCurrentTab = 'cumulative';
    document.querySelectorAll('.modal-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === 'cumulative'));

    document.getElementById('modal-session-id').textContent = s.sessionId;
    const subRatio = s.total > 0 ? ((s.subAgentTokens.total / s.total) * 100).toFixed(1) + '%' : '0%';
    const metaParts = [
      '项目: ' + (s.projectName ?? '-'),
      '开始: ' + (s.firstTs ?? '-').replace('T', ' ').slice(0, 19),
      '结束: ' + (s.lastTs ?? '-').replace('T', ' ').slice(0, 19),
      '持续: ' + s.durationLabel,
      'Assistant 消息: ' + fmtNum(s.messageCount),
      '模型: ' + (s.models ?? []).join(', '),
      '子代理占比: ' + subRatio,
    ];
    document.getElementById('modal-meta').innerHTML = metaParts.join(' &nbsp;|&nbsp; ');

    document.getElementById('modal-input').textContent = fmtNum(s.input);
    document.getElementById('modal-output').textContent = fmtNum(s.output);
    document.getElementById('modal-cache-r').textContent = fmtNum(s.cacheRead);
    document.getElementById('modal-cache-w').textContent = fmtNum(s.cacheWrite);
    document.getElementById('modal-total').textContent = fmtNum(s.total);

    modal.classList.add('show');
    renderModalChart();
  }

  function closeSessionModal() {
    modal.classList.remove('show');
    if (modalChart) { modalChart.destroy(); modalChart = null; }
    modalCurrentSession = null;
  }

  document.getElementById('modal-close').addEventListener('click', closeSessionModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeSessionModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSessionModal(); });

  document.querySelectorAll('.modal-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.modal-tab').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      modalCurrentTab = btn.dataset.tab;
      renderModalChart();
    });
  });

  document.querySelectorAll('#session-table th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const k = th.dataset.sort;
      if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = -1; }
      renderTable();
    });
  });
  document.getElementById('session-filter').addEventListener('input', e => {
    filterText = e.target.value.trim();
    renderTable();
  });
  projectSel.addEventListener('change', e => {
    projectFilter = e.target.value;
    renderTable();
  });

  // 快捷排序按钮
  function setQuickSort(spec) {
    const [k, d] = spec.split(':');
    sortKey = k;
    sortDir = Number(d);
    document.querySelectorAll('button[data-quick-sort]').forEach(b => {
      b.classList.toggle('active', b.dataset.quickSort === spec);
    });
    renderTable();
  }
  document.querySelectorAll('button[data-quick-sort]').forEach(btn => {
    btn.addEventListener('click', () => setQuickSort(btn.dataset.quickSort));
  });
  document.getElementById('clear-filter').addEventListener('click', () => {
    projectFilter = '';
    filterText = '';
    projectSel.value = '';
    document.getElementById('session-filter').value = '';
    renderTable();
  });

  renderTable();
})();
</script>
</body>
</html>`;
}

export async function renderHtml(agg, outPath) {
  const html = buildHtml(agg);
  await writeFile(outPath, html, 'utf8');
  return outPath;
}
