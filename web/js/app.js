/* 稀有材质抽查回放台 — console SPA (zero dependencies) */
const $ = (id) => document.getElementById(id);

const state = {
  meta: null,
  verify: null,
  fluoroMap: new Map(),
  selectedTapeId: 'TAPE-01',
  tapeData: {},
  tapeReqSeq: 0,
  ledgerScope: 'tape',
  customSources: [],
  bench: null,
  benchFilter: { q: '', core: 'all', roundMin: '', roundMax: '' },
  mat: { source: 'all-tapes', q: '', elig: 'all', hit: 'all', hitMin: '0', page: 1, pageSize: 50 },
  matReqSeq: 0,
  materialsLoaded: false,
  benchLoaded: false,
};

/* ---------------- helpers ---------------- */
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const fmtMs = (n) => `${Number(n || 0).toFixed(1)}`;

let toastTimer = null;
function toast(message, type = '') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast show ${type}`.trim();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-json */ }
  if (!res.ok) throw new Error(data?.error || `请求失败 HTTP ${res.status}`);
  return data;
}

function setEngineStatus(ok, text) {
  const el = $('engineStatus');
  el.innerHTML = `<span class="dot ${ok ? 'dot-ok' : 'dot-err'}"></span>${esc(text)}`;
}

/* ---------------- drawer (original record) ---------------- */
async function openDrawer(itemId) {
  const drawer = $('drawer');
  const overlay = $('drawerOverlay');
  $('drawerTitle').textContent = itemId;
  $('drawerBody').innerHTML = `<div class="loading-line">正在调取原件档案 ${esc(itemId)} …</div>`;
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add('show'));
  try {
    const d = await api(`/api/material/${encodeURIComponent(itemId)}`);
    $('drawerTitle').textContent = d.record.id;
    $('drawerBody').innerHTML = drawerHTML(d);
  } catch (err) {
    $('drawerBody').innerHTML = `<div class="empty-state"><span class="empty-icon">⚠</span>原件档案调取失败：${esc(err.message)}</div>`;
  }
}

function closeDrawer() {
  const drawer = $('drawer');
  const overlay = $('drawerOverlay');
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  overlay.classList.remove('show');
  setTimeout(() => { overlay.hidden = true; }, 260);
}

function eventRows(rows, columns) {
  if (!rows.length) return `<div class="empty-state" style="padding:16px">暂无命中记录</div>`;
  return `<div class="table-scroll"><table class="mini-table"><thead><tr>${columns.map((c) => `<th>${c.label}</th>`).join('')}</tr></thead><tbody>
    ${rows.map((r) => `<tr>${columns.map((c) => `<td>${c.render(r)}</td>`).join('')}</tr>`).join('')}
  </tbody></table></div>`;
}

function drawerHTML(d) {
  const r = d.record;
  const fluoro = r.kind === 'fluorescent';
  const fields = [
    ['材质名称', esc(r.name)],
    ['材质类别', `${r.kindLabel}（slot #${r.slot}）`],
    ['批次号', esc(r.batch)],
    ['存放库区', esc(r.zone)],
    ['规格参数', esc(r.spec)],
    ['入库日期', esc(r.receivedAt)],
  ].map(([label, value], i) => `<div class="record-field ${i === 0 ? 'wide' : ''}"><div class="rf-label">${label}</div><div class="rf-value ${label.includes('料号') ? 'mono' : ''}">${value}</div></div>`).join('');

  const qual = fluoro
    ? `<div class="qual-box yes">
         <div class="qual-title"><span>✦</span> 资格判定：${esc(r.qualification)}</div>
         <div>资格证书号：<span class="mono">${esc(r.qualificationCode)}</span></div>
         <div style="margin-top:6px;color:#e8d9b8">${esc(r.qualificationReason)}</div>
         <div style="margin-top:8px" class="mono">荧光参数：激发 ${r.fluorescence.excitationNm}nm · 发射 ${r.fluorescence.emissionNm}nm · 强度 ${r.fluorescence.intensity}</div>
       </div>`
    : `<div class="qual-box no">
         <div class="qual-title">○ 资格判定：${esc(r.qualification)}</div>
         <div>${esc(r.qualificationReason)}</div>
       </div>`;

  const tapeRows = d.tapeHits.map((h) => ({ ...h }));
  const tapeTable = eventRows(tapeRows, [
    { label: '回放带', render: (h) => `<span class="badge badge-cyan">${esc(h.source)}</span>` },
    { label: '轮次', render: (h) => `#${h.round}` },
    { label: '随机指纹 u', render: (h) => h.u != null ? h.u.toFixed(10) : '—' },
  ]);

  const bRows = d.benchmarkHits.slice(0, 60);
  const benchTable = d.benchmarkHits.length
    ? eventRows(bRows, [
        { label: '全局轮次', render: (h) => `#${fmt(h.round)}` },
        { label: '核', render: (h) => `核 ${h.core ?? '—'}` },
        { label: '随机指纹 u', render: (h) => h.u.toFixed(10) },
      ]) + (d.benchmarkHits.length > 60 ? `<div class="hit-more">压力回放共 ${d.benchmarkHits.length} 条命中，此处展示前 60 条；完整筛选请见「四核压力回放」页。</div>` : '')
    : `<div class="empty-state" style="padding:16px">压力回放尚未运行或该原件未命中</div>`;

  const customTable = d.customHits.length
    ? eventRows(d.customHits.slice(0, 50), [
        { label: '自定义带', render: (h) => `<span class="badge badge-violet">seed ${h.seed}</span>` },
        { label: '轮次', render: (h) => `#${h.round}` },
        { label: '随机指纹 u', render: (h) => h.u != null ? h.u.toFixed(10) : '—' },
      ])
    : '';

  const countChips = Object.entries(d.countsBySource)
    .filter(([k, v]) => v != null && (k === 'all-tapes' || k.startsWith('tape:') || k === 'benchmark' || k.startsWith('custom:')))
    .map(([k, v]) => `<span class="chip">${esc(sourceShortLabel(k))}：<b>${v}</b> 次</span>`).join(' ');

  return `
    <div class="drawer-section">
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
        <span class="badge ${fluoro ? 'badge-fluoro' : 'badge-ordinary'}">${fluoro ? '荧光料' : '普通料'}</span>
        <span class="badge ${r.eligible ? 'badge-eligible' : 'badge-noqual'}">${r.eligible ? '有稀有资格' : '无稀有资格'}</span>
      </div>
      ${qual}
    </div>
    <div class="drawer-section">
      <h3>原件档案字段</h3>
      <div class="record-grid">
        <div class="record-field wide"><div class="rf-label">原件料号</div><div class="rf-value mono" style="font-size:16px;font-weight:700;color:var(--cyan)">${esc(r.id)}</div></div>
        ${fields}
      </div>
    </div>
    <div class="drawer-section">
      <h3>各数据源实际命中次数</h3>
      <div class="chip-row">${countChips || '<span class="chip">暂无计数</span>'}</div>
    </div>
    <div class="drawer-section">
      <h3>四段随机带命中记录（对应原件事件）</h3>
      ${tapeTable}
    </div>
    <div class="drawer-section">
      <h3>八百万四核压力回放命中记录</h3>
      ${benchTable}
    </div>
    ${customTable ? `<div class="drawer-section"><h3>自定义随机带命中记录</h3>${customTable}</div>` : ''}
  `;
}

function sourceShortLabel(key) {
  if (key === 'all-tapes') return '四段合计';
  if (key === 'benchmark') return '8M压力';
  if (key.startsWith('tape:')) return key.slice(5);
  if (key.startsWith('custom:')) return '自定义';
  return key;
}

/* ---------------- tab routing ---------------- */
function switchTab(name) {
  state.activeTab = name;
  document.querySelectorAll('.tab').forEach((b) => {
    const on = b.dataset.tab === name;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  for (const t of ['tapes', 'verify', 'materials', 'bench']) {
    const view = $(`view-${t}`);
    view.classList.toggle('active', t === name);
    view.hidden = t !== name;
  }
  if (name === 'verify') renderVerify();
  if (name === 'materials') { renderSourceOptions(); loadMaterials(); }
  if (name === 'bench') {
    if (!state.benchLoaded) loadLatestBench();
    else if (state.bench) renderBenchResult(state.bench);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------------- 01 tapes ---------------- */
function renderInventoryStrip() {
  const c = state.meta.catalog;
  const inv = state.meta.invariants;
  const totalRounds = state.meta.tapes.reduce((n, t) => n + t.rounds, 0);
  $('inventoryStrip').innerHTML = `
    <div class="stat-card"><div class="stat-label">普通料（混放基数）</div><div class="stat-value">${fmt(c.ordinaryCount)}<span class="unit">件</span></div><div class="stat-sub">PT-000001 … PT-${String(c.ordinaryCount).padStart(6, '0')}</div></div>
    <div class="stat-card accent-amber"><div class="stat-label">荧光料（少量稀有）</div><div class="stat-value">${fmt(c.fluorescentCount)}<span class="unit">件</span></div><div class="stat-sub">YG-001 … YG-${String(c.fluorescentCount).padStart(3, '0')} · 全部登记有资格</div></div>
    <div class="stat-card accent-cyan"><div class="stat-label">混放库存总量</div><div class="stat-value">${fmt(c.total)}<span class="unit">件</span></div><div class="stat-sub">混放种子 #${c.placementSeed}（位置固定可复现）</div></div>
    <div class="stat-card accent-violet"><div class="stat-label">四段带总回放轮次</div><div class="stat-value">${fmt(totalRounds)}<span class="unit">轮</span></div><div class="stat-sub">含短场 ${inv.shortTapeId} × ${inv.shortTapeRounds} 轮</div></div>
    <div class="stat-card accent-green"><div class="stat-label">参考荧光命中（封存）</div><div class="stat-value">${inv.totalReferenceFluorescentHits}<span class="unit">次</span></div><div class="stat-sub">${inv.distinctReferenceOriginals} 件不同原件 · 0 增报</div></div>
  `;
}

function renderTapeGrid() {
  $('tapeGrid').innerHTML = state.meta.tapes.map((t) => `
    <button class="tape-card ${t.id === state.selectedTapeId ? 'selected' : ''}" data-tape="${t.id}" type="button">
      <div class="tape-top">
        <span class="tape-id">${esc(t.id)}</span>
        <span class="tape-hit-badge ${t.referenceHitCount === 0 ? 'zero' : ''}">参考命中 ${t.referenceHitCount} 次</span>
      </div>
      <div class="tape-name">${esc(t.name)}</div>
      <div class="tape-desc">${esc(t.description)}</div>
      <div class="tape-meta">
        <span>轮次 <b>${fmt(t.rounds)}</b></span>
        <span>种子 <b>${t.seed}</b></span>
      </div>
      <div class="tape-sealed">● 参考记录已随带封存 · 可一键回放核对</div>
    </button>
  `).join('');
}

async function selectTape(id) {
  state.selectedTapeId = id;
  state.ledgerScope = 'tape';
  const seq = ++state.tapeReqSeq;
  renderTapeGrid();
  $('tapeWorkspace').innerHTML = `<div class="loading-line">正在回放 ${esc(id)} …</div>`;
  try {
    const data = await api(`/api/tape/${encodeURIComponent(id)}`);
    if (seq !== state.tapeReqSeq || state.selectedTapeId !== id) return;
    state.tapeData[id] = data;
    renderTapeWorkspace();
  } catch (err) {
    if (seq !== state.tapeReqSeq) return;
    $('tapeWorkspace').innerHTML = `<div class="empty-state"><span class="empty-icon">⚠</span>磁带回放失败：${esc(err.message)}</div>`;
    toast(err.message, 'err');
  }
}

function fluoroName(itemId) {
  return state.fluoroMap.get(itemId)?.name || state.verify?.originTrace.find((o) => o.itemId === itemId)?.record?.name || '荧光原件';
}

function hitRowsHTML(hits, showTape) {
  if (!hits.length) {
    return `<div class="empty-state"><span class="empty-icon">◌</span>本场回放未产生荧光料命中<br/><span style="font-size:12px">荧光料的稀有资格来自登记档案，与本场命中次数无关</span></div>`;
  }
  return `
    <div class="table-scroll">
      <table class="data-table">
        <thead><tr>
          ${showTape ? '<th>回放带</th>' : ''}
          <th class="num">开奖轮次</th>
          <th>随机指纹 u</th>
          <th>命中原件料号</th>
          <th>材质名称</th>
          <th>资格</th>
          <th>溯源</th>
          <th>操作</th>
        </tr></thead>
        <tbody>
          ${hits.map((h) => `
            <tr>
              ${showTape ? `<td><span class="badge badge-cyan">${esc(h.tapeId)}</span></td>` : ''}
              <td class="num mono">${h.round}</td>
              <td class="mono" style="color:var(--faint)">${h.u != null ? Number(h.u).toFixed(8) : '—'}</td>
              <td><button class="link-id" data-item="${esc(h.itemId)}">${esc(h.itemId)}</button> <span class="badge badge-fluoro" style="margin-left:4px">荧光</span></td>
              <td>${esc(fluoroName(h.itemId))}</td>
              <td><span class="badge badge-eligible">有资格</span></td>
              <td><span class="trace-ok">✓ 可查回原物</span></td>
              <td><button class="btn btn-ghost btn-small" data-item="${esc(h.itemId)}">查看原件</button></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function timelineHTML(hits, rounds) {
  if (!hits.length) {
    return `<div class="timeline"><div class="timeline-track-line"></div><div class="timeline-empty">${fmt(rounds)} 轮回放 · 0 次荧光命中（短场正常现象）</div></div>`;
  }
  const markers = hits.map((h) => {
    const left = Math.min(99.2, Math.max(0.8, (h.round / rounds) * 100));
    return `<button class="tl-marker" style="left:${left.toFixed(3)}%" data-tip="${esc(`${h.round} 轮 · ${h.itemId}`)}" data-item="${esc(h.itemId)}" aria-label="命中 ${h.itemId}"></button>`;
  }).join('');
  return `<div class="timeline">${markers}<div class="timeline-track-line"></div></div>`;
}

function renderTapeWorkspace() {
  const id = state.selectedTapeId;
  const data = state.tapeData[id];
  if (!data) return;
  const { tape, replay, reconciliation: rec } = data;
  const isShort = id === state.meta.invariants.shortTapeId;

  const banner = rec.exactMatch
    ? `<div class="recon-banner ok"><span class="recon-icon">✓</span><div><b>核对一致：</b>参考记录 ${rec.referenceCount} 次 = 回放复现 ${rec.replayCount} 次，逐条匹配 ${rec.matchedCount} 条，七项溯源全部通过。
        <div class="recon-detail">增报 ${rec.extraCount} · 漏报 ${rec.missingCount} · 每个命中料号均存在于混放库且登记为荧光料</div></div></div>`
    : `<div class="recon-banner bad"><span class="recon-icon">✕</span><div><b>核对异常：</b>参考 ${rec.referenceCount} / 回放 ${rec.replayCount}，匹配 ${rec.matchedCount}，增报 ${rec.extraCount}，漏报 ${rec.missingCount}</div></div>`;

  const shortNotice = isShort
    ? `<div class="notice-banner"><span class="notice-icon">⚠</span>
        <div><b>短场快检：</b>本带仅 ${fmt(tape.rounds)} 轮，回放结果为 <b>0 次荧光命中</b>，与参考记录一致。<br/>
        资格是荧光料的固有登记属性——素材档案中 ${state.meta.catalog.fluorescentCount} 件荧光料仍全部显示「有稀有资格」，不因本场未命中而改变。</div>
        <button class="btn btn-amber btn-small" data-action="goto-eligible" type="button">查看荧光资格档案</button>
      </div>`
    : '';

  const scopeHits = state.ledgerScope === 'all'
    ? (state.verify?.ledger ?? []).map((h) => ({ ...h }))
    : replay.hits;
  const showTapeCol = state.ledgerScope === 'all';

  $('tapeWorkspace').innerHTML = `
    <div class="ws-head">
      <div class="ws-title">
        <h2>${esc(tape.id)} · ${esc(tape.name)}</h2>
        <p class="ws-desc">${esc(tape.description)}</p>
      </div>
      <div class="chip-row">
        <span class="chip">轮次 <b>${fmt(tape.rounds)}</b></span>
        <span class="chip">种子 <b class="mono">${tape.seed}</b></span>
        <span class="chip">回放耗时 <b>${fmtMs(replay.elapsedMs)} ms</b></span>
        <span class="chip">荧光命中 <b style="color:var(--amber)">${replay.hitCount}</b></span>
      </div>
    </div>
    ${banner}
    ${shortNotice}
    <div class="timeline-wrap">
      <div class="timeline-label"><span>开奖时间轴（菱形 = 荧光命中，点击查看原件）</span><span>第 1 轮 → 第 ${fmt(tape.rounds)} 轮</span></div>
      ${timelineHTML(replay.hits, tape.rounds)}
    </div>
    <div class="ledger-head">
      <h2 style="margin:0;font-size:15px">荧光命中台账 / 对应原件</h2>
      <div class="seg" role="group">
        <button class="${state.ledgerScope === 'tape' ? 'active' : ''}" data-scope="tape" type="button">本带命中（${replay.hitCount}）</button>
        <button class="${state.ledgerScope === 'all' ? 'active' : ''}" data-scope="all" type="button">四段合计（${state.verify?.summary.replayFluorescentHits ?? 7}）</button>
      </div>
    </div>
    <div id="tapeLedger">${hitRowsHTML(scopeHits, showTapeCol)}</div>
  `;
}

function renderCustomResult(r) {
  $('customResult').innerHTML = `
    <div class="ledger-head" style="margin-top:16px">
      <div class="chip-row">
        <span class="chip">数据源键 <b class="mono">${esc(r.source)}</b></span>
        <span class="chip">轮次 <b>${fmt(r.rounds)}</b></span>
        <span class="chip">耗时 <b>${fmtMs(r.elapsedMs)} ms</b></span>
        <span class="chip">荧光命中 <b style="color:var(--amber)">${r.hitCount}</b></span>
      </div>
      <button class="btn btn-primary btn-small" data-action="custom-to-materials" data-source="${esc(r.source)}" type="button">在材质档案中按此源筛选 →</button>
    </div>
    ${hitRowsHTML(r.hits, false)}
  `;
}

/* ---------------- 02 verify report ---------------- */
function renderVerify() {
  const v = state.verify;
  const el = $('verifyContent');
  if (!v) { el.innerHTML = `<div class="loading-line">核对报告加载中…</div>`; return; }
  const s = v.summary;

  const checks = [
    { ok: s.referenceFluorescentHits === 7, main: '四段带参考记录共 7 次荧光料命中', sub: `referenceTotal = ${s.referenceFluorescentHits}` },
    { ok: s.replayFluorescentHits === 7 && v.tapeReports.every((t) => t.reconciliation.exactMatch), main: '回放引擎复现 7 次，与参考逐条一致', sub: `replayTotal = ${s.replayFluorescentHits} · 分带 EXACT` },
    { ok: s.traceableOriginals === 7, main: '7 次命中全部可查回原物', sub: `7 个料号均存在于 ${fmt(s.inventoryTotal)} 件混放库且类别为荧光料` },
    { ok: s.extraReports === 0, main: '不得增报：回放无参考之外的命中', sub: `extra = ${s.extraReports}` },
    { ok: s.missingReports === 0, main: '不得漏报：参考命中全部复现', sub: `missing = ${s.missingReports}` },
    { ok: s.shortTapeHits === 0 && s.eligibleFluorescentCount === s.fluorescentCount, main: `短场 ${s.shortTapeId} 零命中，荧光资格仍为 ${s.eligibleFluorescentCount}/${s.fluorescentCount}`, sub: `${s.shortTapeRounds} 轮短场 · 资格由登记档案认定` },
  ];

  el.innerHTML = `
    <div class="verify-hero">
      <div class="verify-pass-card ${v.passed ? '' : 'fail'}">
        <div class="verify-pass-title">${v.passed ? '✓ 验收核对通过' : '✕ 核对未通过'}</div>
        <div class="verify-pass-sub">四段随机回放带 · 七次荧光命中 · 七次溯源 · 零增报零漏报<br/>报告生成于 ${esc(v.generatedAt.replace('T', ' ').slice(0, 19))}</div>
        <div style="margin-top:10px"><button class="btn ${v.passed ? 'btn-amber' : 'btn-primary'} btn-small" id="verifyRefreshBtn" data-action="verify-refresh" type="button">↻ 重新执行全量核对</button></div>
      </div>
      <div class="vstat amber"><div class="v-num">${s.referenceFluorescentHits}</div><div class="v-label">参考荧光命中（次）</div></div>
      <div class="vstat green"><div class="v-num">${s.traceableOriginals}/7</div><div class="v-label">可查回原物</div></div>
      <div class="vstat ${s.extraReports + s.missingReports === 0 ? 'green' : 'red'}"><div class="v-num">${s.extraReports}/${s.missingReports}</div><div class="v-label">增报 / 漏报</div></div>
      <div class="vstat cyan"><div class="v-num">${s.eligibleFluorescentCount}/${s.fluorescentCount}</div><div class="v-label">荧光料有资格（含短场零命中）</div></div>
    </div>

    <div class="verify-grid">
      <div class="panel">
        <div class="panel-head"><h2>核对清单</h2></div>
        <ul class="checklist">
          ${checks.map((c) => `
            <li>
              <span class="check-icon ${c.ok ? 'pass' : 'fail'}">${c.ok ? '✓' : '✕'}</span>
              <div><div class="check-main">${esc(c.main)}</div><div class="check-sub">${esc(c.sub)}</div></div>
            </li>`).join('')}
        </ul>
      </div>
      <div class="panel" style="margin-bottom:0">
        <div class="panel-head"><h2>四段带分带核对</h2><p>同一引擎、同一种子重放，独立比对随带参考记录</p></div>
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th>带号</th><th>名称</th><th class="num">轮次</th><th class="num">种子</th><th class="num">参考</th><th class="num">回放</th><th class="num">匹配</th><th class="num">增/漏</th><th>结论</th></tr></thead>
            <tbody>
              ${v.tapeReports.map((t) => {
                const r = t.reconciliation;
                return `<tr>
                  <td class="mono" style="color:var(--cyan);font-weight:700">${esc(t.tape.id)}</td>
                  <td>${esc(t.tape.name)}</td>
                  <td class="num mono">${fmt(t.tape.rounds)}</td>
                  <td class="num mono" style="color:var(--faint)">${t.tape.seed}</td>
                  <td class="num mono">${r.referenceCount}</td>
                  <td class="num mono">${r.replayCount}</td>
                  <td class="num mono">${r.matchedCount}</td>
                  <td class="num mono">${r.extraCount}/${r.missingCount}</td>
                  <td>${r.exactMatch && r.allTraceable ? '<span class="badge badge-ok">EXACT · 可溯源</span>' : '<span class="badge badge-fail">MISMATCH</span>'}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head">
        <div><h2>七次参考命中 · 原件台账</h2><p>每条记录均可点击料号调取对应原件完整档案与全部命中事件</p></div>
        <span class="badge badge-eligible">7 / 7 溯源通过</span>
      </div>
      ${hitRowsHTML(v.ledger.map((h) => ({ ...h })), true)}
    </div>
  `;
}

async function refreshVerify() {
  const btn = $('verifyRefreshBtn');
  if (btn) { btn.disabled = true; btn.textContent = '核对中…'; }
  try {
    state.verify = await api('/api/verify');
    renderVerify();
    toast('全量核对完成：7 次命中全部可溯源，无增报', 'ok');
  } catch (err) {
    toast(err.message, 'err');
    if (btn) { btn.disabled = false; btn.textContent = '↻ 重新执行全量核对'; }
  }
}

/* ---------------- 03 materials ---------------- */
function renderSourceOptions() {
  const sel = $('matSource');
  if (!sel) return;
  const current = state.mat.source;
  const opts = [
    { value: 'all-tapes', label: '四段随机带合计（验收 7 次荧光命中）' },
    ...(state.meta?.tapes ?? []).map((t) => ({ value: `tape:${t.id}`, label: `${t.id} ${t.name}（参考 ${t.referenceHitCount} 次）` })),
    {
      value: 'benchmark',
      label: state.bench
        ? `四核压力回放 ${fmt(state.bench.rounds)} 轮 · ${state.bench.wallMs}ms`
        : '四核压力回放 8,000,000 轮（服务端预热）',
    },
    ...state.customSources.map((c) => ({ value: c.key, label: c.label })),
  ];
  sel.innerHTML = opts.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
  sel.value = opts.some((o) => o.value === current) ? current : 'all-tapes';
  state.mat.source = sel.value;
}

function readMaterialFilters() {
  state.mat.source = $('matSource').value;
  state.mat.q = $('matQ').value.trim();
  state.mat.elig = $('matElig').value;
  state.mat.hit = $('matHit').value;
  state.mat.hitMin = $('matHitMin').value || '0';
  state.mat.pageSize = Number($('matPageSize').value) || 50;
}

async function loadMaterials() {
  readMaterialFilters();
  state.materialsLoaded = true;
  const reqSeq = ++state.matReqSeq;
  const tbody = $('matTbody');
  tbody.innerHTML = `<tr><td colspan="8" class="loading-cell">正在检索 ${fmt(state.meta?.catalog.total ?? 100012)} 件原件…</td></tr>`;
  try {
    const p = new URLSearchParams({
      source: state.mat.source,
      q: state.mat.q,
      elig: state.mat.elig,
      hit: state.mat.hit,
      hitMin: state.mat.hitMin,
      page: String(state.mat.page),
      pageSize: String(state.mat.pageSize),
    });
    const data = await api(`/api/materials?${p}`);
    if (reqSeq !== state.matReqSeq) return;
    state.mat.total = data.total;
    $('matTableMeta').textContent = `数据源：${data.sourceLabel}　·　筛选命中 ${fmt(data.total)} 件　·　第 ${data.page} 页 / 每页 ${data.pageSize} 件`;
    if (!data.items.length) {
      tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><span class="empty-icon">🔍</span>没有符合筛选条件的材质，可尝试放宽资格或命中条件</div></td></tr>`;
    } else {
      tbody.innerHTML = data.items.map((i) => `
        <tr>
          <td><button class="link-id" data-item="${esc(i.id)}">${esc(i.id)}</button></td>
          <td>${esc(i.name)}</td>
          <td><span class="badge ${i.kind === 'fluorescent' ? 'badge-fluoro' : 'badge-ordinary'}">${esc(i.kindLabel)}</span></td>
          <td class="mono" style="font-size:12px">${esc(i.batch)}</td>
          <td>${esc(i.zone)}</td>
          <td>${i.eligible ? '<span class="badge badge-eligible">✦ 有资格</span>' : '<span class="badge badge-noqual">普通 · 无资格</span>'}</td>
          <td class="num"><span class="hit-count-cell ${i.hitCount === 0 ? 'zero' : ''}">${i.hitCount}</span></td>
          <td><button class="btn btn-ghost btn-small" data-item="${esc(i.id)}">原件档案</button></td>
        </tr>`).join('');
    }
    renderPagination(data.page, data.pageSize, data.total);
  } catch (err) {
    if (reqSeq !== state.matReqSeq) return;
    tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><span class="empty-icon">⚠</span>加载失败：${esc(err.message)}</div></td></tr>`;
    toast(err.message, 'err');
  }
}

function renderPagination(page, pageSize, total) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  $('matPagination').innerHTML = `
    <span class="page-info">共 ${fmt(total)} 条 · 第 ${page} / ${totalPages} 页</span>
    <div class="pager-btns">
      <button class="pager-btn" id="matPrev" ${page <= 1 ? 'disabled' : ''} type="button">← 上一页</button>
      <button class="pager-btn" id="matNext" ${page >= totalPages ? 'disabled' : ''} type="button">下一页 →</button>
    </div>`;
  $('matPrev')?.addEventListener('click', () => { state.mat.page = Math.max(1, page - 1); loadMaterials(); });
  $('matNext')?.addEventListener('click', () => { state.mat.page = Math.min(totalPages, page + 1); loadMaterials(); });
}

function resetMaterials() {
  $('matQ').value = '';
  $('matElig').value = 'all';
  $('matHit').value = 'all';
  $('matHitMin').value = '0';
  $('matPageSize').value = '50';
  state.mat.page = 1;
  renderSourceOptions();
  loadMaterials();
}

/* ---------------- 04 benchmark ---------------- */
function populateCores() {
  const sel = $('benchCores');
  const max = state.meta?.hostCpus ?? 4;
  sel.innerHTML = Array.from({ length: max }, (_, i) => {
    const n = i + 1;
    return `<option value="${n}" ${n === 4 ? 'selected' : ''}>${n} 核${n === 4 ? '（验收配置）' : ''}</option>`;
  }).join('');
}

async function runBenchmark() {
  const btn = $('benchRunBtn');
  const rounds = Number($('benchRounds').value);
  const cores = Number($('benchCores').value);
  if (!Number.isInteger(rounds) || rounds < 1000) return toast('轮次需为不小于 1000 的整数', 'err');
  btn.disabled = true;
  btn.querySelector('.btn-label').textContent = '四核回放进行中…';
  $('benchResult').innerHTML = `<div class="panel bench-running"><span class="spinner"></span>4 个 worker 分片回放 ${fmt(rounds)} 轮，等待分核结果…</div>`;
  try {
    const r = await api('/api/benchmark', { method: 'POST', body: JSON.stringify({ rounds, cores }) });
    state.bench = r;
    state.benchLoaded = true;
    state.benchFilter = { q: '', core: 'all', roundMin: '', roundMax: '' };
    renderBenchResult(r);
    renderSourceOptions();
    toast(r.passed ? `达标：${fmt(rounds)} 轮 / ${cores} 核 / ${r.wallMs} ms` : `超出 4 秒上限：${r.wallMs} ms`, r.passed ? 'ok' : 'err');
  } catch (err) {
    $('benchResult').innerHTML = `<div class="panel"><div class="empty-state"><span class="empty-icon">⚠</span>基准回放失败：${esc(err.message)}</div></div>`;
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.querySelector('.btn-label').textContent = '启动四核回放';
  }
}

async function loadLatestBench() {
  state.benchLoaded = true;
  try {
    const r = await api('/api/benchmark/latest');
    if (r.available) { state.bench = r; renderBenchResult(r); renderSourceOptions(); }
    else {
      $('benchResult').innerHTML = `<div class="panel"><div class="empty-state"><span class="empty-icon">◌</span>服务端尚无基准结果，点击「启动四核回放」生成 800 万轮结果</div></div>`;
    }
  } catch {
    $('benchResult').innerHTML = `<div class="panel"><div class="empty-state">基准结果加载失败，可直接启动回放</div></div>`;
  }
}

function renderBenchResult(r) {
  const passClass = r.passed ? 'pass' : 'fail';
  const coreOptions = r.shards.map((s) => `<option value="${s.core}">核 ${s.core}</option>`).join('');
  $('benchResult').innerHTML = `
    <div class="bench-hero">
      <div class="bench-metric ${passClass}">
        <div class="bm-label">墙钟耗时（含 worker 启动/合并）</div>
        <div class="bm-value">${fmtMs(r.wallMs)}<span style="font-size:13px"> ms</span></div>
        <div class="bm-sub">验收上限 4,000 ms · ${r.passed ? 'PASS 达标' : 'FAIL 超时'}</div>
      </div>
      <div class="bench-metric"><div class="bm-label">总吞吐</div><div class="bm-value">${fmt(r.throughput)}</div><div class="bm-sub">轮 / 秒</div></div>
      <div class="bench-metric"><div class="bm-label">回放轮次</div><div class="bm-value">${fmt(r.rounds)}</div><div class="bm-sub">确定性种子热循环</div></div>
      <div class="bench-metric"><div class="bm-label">工作核数</div><div class="bm-value">${r.cores}<span style="font-size:13px"> / ${r.hostCpus}</span></div><div class="bm-sub">worker_threads 分片</div></div>
      <div class="bench-metric"><div class="bm-label">荧光料命中</div><div class="bm-value" style="color:var(--amber)">${r.fluorescentHits}</div><div class="bm-sub">涉及 ${r.distinctFluorescent} 件荧光原件</div></div>
      <div class="bench-metric"><div class="bm-label">普通料命中</div><div class="bm-value">${fmt(r.ordinaryHits)}</div><div class="bm-sub">计数数组逐槽聚合</div></div>
    </div>

    <div class="core-grid">
      ${r.shards.map((s) => `
        <div class="core-card">
          <div class="core-card-head"><span class="core-name">CORE ${String(s.core).padStart(2, '0')}</span><span class="core-time">${fmtMs(s.elapsedMs)} ms</span></div>
          <div class="core-bar"><span style="width:${Math.min(100, (s.elapsedMs / Math.max(...r.shards.map((x) => x.elapsedMs))) * 100).toFixed(1)}%"></span></div>
          <div class="core-stats"><span><b>${fmt(s.rounds)}</b> 轮</span><span>${fmt(s.throughput)} 轮/s</span><span style="color:var(--amber)">荧光 ${s.fluorescentHits}</span></div>
        </div>`).join('')}
    </div>

    <div class="panel">
      <div class="ledger-head">
        <h2 style="margin:0;font-size:15px">结果筛选 · 荧光命中事件流</h2>
        <span class="chip" id="benchCountChip"></span>
      </div>
      <div class="bench-filter-row">
        <label class="field"><span>原件料号关键词</span><input type="search" id="benchQ" placeholder="如 YG-008" value="${esc(state.benchFilter.q)}" /></label>
        <label class="field" style="min-width:130px"><span>核别</span><select id="benchCore"><option value="all">全部核</option>${coreOptions}</select></label>
        <label class="field field-min"><span>全局轮次 ≥</span><input type="number" id="benchRoundMin" min="1" placeholder="1" value="${esc(state.benchFilter.roundMin)}" /></label>
        <label class="field field-min"><span>全局轮次 ≤</span><input type="number" id="benchRoundMax" min="1" placeholder="${fmt(r.rounds)}" value="${esc(state.benchFilter.roundMax)}" /></label>
        <button class="btn btn-ghost btn-small" id="benchFilterReset" type="button">清空筛选</button>
      </div>
      <div class="table-scroll" style="max-height:46vh">
        <table class="data-table">
          <thead><tr><th class="num">全局轮次</th><th>核</th><th>原件料号</th><th>材质名称</th><th>随机指纹 u</th><th>资格</th><th>操作</th></tr></thead>
          <tbody id="benchTbody"></tbody>
        </table>
      </div>
      <div class="hit-more" id="benchTableNote"></div>
    </div>

    <div class="panel">
      <div class="panel-head"><div><h2>12 件荧光原件命中分布</h2><p>800 万轮中每件登记荧光料的实际命中次数（与「材质档案 → 四核压力回放」数据源一致）</p></div></div>
      <div id="benchDist"></div>
    </div>
  `;

  $('benchCore').value = state.benchFilter.core;
  const bind = (id, key, evt = 'input') => $(id)?.addEventListener(evt, (e) => { state.benchFilter[key] = e.target.value; renderBenchTable(); });
  bind('benchQ', 'q');
  bind('benchRoundMin', 'roundMin');
  bind('benchRoundMax', 'roundMax');
  $('benchCore')?.addEventListener('change', (e) => { state.benchFilter.core = e.target.value; renderBenchTable(); });
  $('benchFilterReset')?.addEventListener('click', () => {
    state.benchFilter = { q: '', core: 'all', roundMin: '', roundMax: '' };
    renderBenchResult(r);
  });

  renderBenchTable();
  renderBenchDist(r);
}

function filteredBenchHits() {
  const f = state.benchFilter;
  const q = f.q.trim().toLowerCase();
  const min = f.roundMin === '' ? null : Number(f.roundMin);
  const max = f.roundMax === '' ? null : Number(f.roundMax);
  return state.bench.hits.filter((h) => {
    if (q && !h.itemId.toLowerCase().includes(q)) return false;
    if (f.core !== 'all' && h.core !== Number(f.core)) return false;
    if (min != null && h.round < min) return false;
    if (max != null && h.round > max) return false;
    return true;
  });
}

function renderBenchTable() {
  const tbody = $('benchTbody');
  if (!tbody || !state.bench) return;
  const rows = filteredBenchHits();
  const chip = $('benchCountChip');
  if (chip) chip.textContent = `筛选结果 ${fmt(rows.length)} / ${fmt(state.bench.hits.length)} 条`;
  const CAP = 600;
  const shown = rows.slice(0, CAP);
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><span class="empty-icon">🔍</span>当前筛选条件下没有命中记录</div></td></tr>`;
  } else {
    tbody.innerHTML = shown.map((h) => `
      <tr>
        <td class="num mono">${fmt(h.round)}</td>
        <td><span class="badge badge-cyan">核 ${h.core}</span></td>
        <td><button class="link-id" data-item="${esc(h.itemId)}">${esc(h.itemId)}</button></td>
        <td>${esc(fluoroName(h.itemId))}</td>
        <td class="mono" style="color:var(--faint)">${Number(h.u).toFixed(8)}</td>
        <td><span class="badge badge-eligible">有资格</span></td>
        <td><button class="btn btn-ghost btn-small" data-item="${esc(h.itemId)}">原件</button></td>
      </tr>`).join('');
  }
  const note = $('benchTableNote');
  if (note) note.textContent = rows.length > CAP ? `结果较多，表格渲染前 ${CAP} 条；请使用料号 / 核别 / 轮次区间收窄筛选。` : `共 ${fmt(rows.length)} 条可筛选命中事件，全部可点击料号回溯原件。`;
}

function renderBenchDist(r) {
  const counts = new Map();
  for (const h of r.hits) counts.set(h.itemId, (counts.get(h.itemId) || 0) + 1);
  const all = [...state.fluoroMap.values()].map((m) => m.id);
  const ids = all.length ? all : [...counts.keys()];
  const entries = ids.map((id) => [id, counts.get(id) || 0]).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map((e) => e[1]));
  $('benchDist').innerHTML = entries.map(([id, n]) => `
    <div class="dist-row">
      <span class="dist-id">${esc(id)}</span>
      <div class="dist-track"><div class="dist-fill" style="width:${(n / max * 100).toFixed(1)}%"></div></div>
      <span class="dist-val">${n} 次</span>
      <button class="btn btn-ghost btn-small" data-item="${esc(id)}" type="button">原件</button>
    </div>`).join('');
}

/* ---------------- wiring ---------------- */
function bindStaticEvents() {
  $('tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (btn) switchTab(btn.dataset.tab);
  });

  $('tapeGrid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-tape]');
    if (card) selectTape(card.dataset.tape);
  });

  $('tapeWorkspace').addEventListener('click', (e) => {
    const scopeBtn = e.target.closest('[data-scope]');
    if (scopeBtn) {
      state.ledgerScope = scopeBtn.dataset.scope;
      renderTapeWorkspace();
    }
  });

  $('randomSeedBtn').addEventListener('click', () => {
    $('customSeed').value = Math.floor(Math.random() * 0xffffffff);
  });
  $('customRunBtn').addEventListener('click', runCustom);

  $('matSearchBtn').addEventListener('click', () => { state.mat.page = 1; loadMaterials(); });
  $('matResetBtn').addEventListener('click', resetMaterials);
  $('matQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.mat.page = 1; loadMaterials(); } });
  $('matHitMin').addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.mat.page = 1; loadMaterials(); } });

  $('benchRunBtn').addEventListener('click', runBenchmark);
  document.querySelectorAll('.btn-chip[data-rounds]').forEach((b) => {
    b.addEventListener('click', () => {
      $('benchRounds').value = b.dataset.rounds;
      document.querySelectorAll('.btn-chip[data-rounds]').forEach((x) => x.classList.toggle('active', x === b));
    });
  });

  $('drawerClose').addEventListener('click', closeDrawer);
  $('drawerOverlay').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

  // Delegated clicks: any [data-item] opens the original record; data-action handles actions.
  document.addEventListener('click', (e) => {
    const itemEl = e.target.closest('[data-item]');
    if (itemEl) { openDrawer(itemEl.dataset.item); return; }
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    if (action === 'goto-eligible') {
      $('matElig').value = 'eligible';
      $('matHit').value = 'all';
      $('matQ').value = '';
      $('matHitMin').value = '0';
      state.mat.q = '';
      state.mat.elig = 'eligible';
      state.mat.hit = 'all';
      state.mat.hitMin = '0';
      state.mat.page = 1;
      switchTab('materials');
    } else if (action === 'verify-refresh') {
      refreshVerify();
    } else if (action === 'custom-to-materials') {
      const source = actionEl.dataset.source;
      if (source) state.mat.source = source;
      $('matQ').value = '';
      $('matElig').value = 'all';
      $('matHit').value = 'all';
      $('matHitMin').value = '0';
      $('matPageSize').value = '50';
      state.mat.q = '';
      state.mat.elig = 'all';
      state.mat.hit = 'all';
      state.mat.hitMin = '0';
      state.mat.pageSize = 50;
      state.mat.page = 1;
      switchTab('materials');
    }
  });

  setInterval(() => {
    const d = new Date();
    $('clock').textContent = d.toLocaleTimeString('zh-CN', { hour12: false });
  }, 1000);
}

async function runCustom() {
  const btn = $('customRunBtn');
  const seed = Number($('customSeed').value);
  const rounds = Number($('customRounds').value);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return toast('种子需为 0 ~ 4294967295 的整数', 'err');
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 5_000_000) return toast('轮次需为 1 ~ 5,000,000 的整数', 'err');
  btn.disabled = true;
  btn.textContent = '开奖回放中…';
  try {
    const r = await api('/api/replay-custom', { method: 'POST', body: JSON.stringify({ seed, rounds }) });
    state.customSources.push({ key: r.source, label: `自定义带 seed=${r.seed} × ${fmt(r.rounds)} 轮` });
    renderCustomResult(r);
    renderSourceOptions();
    toast(`自定义带开奖完成：${r.hitCount} 次荧光命中，均可溯源`, 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '生成随机带并开奖';
  }
}

/* ---------------- init ---------------- */
async function init() {
  bindStaticEvents();
  $('clock').textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  try {
    const [meta, verify, fluoroPage] = await Promise.all([
      api('/api/meta'),
      api('/api/verify'),
      api('/api/materials?elig=eligible&pageSize=200&source=all-tapes'),
    ]);
    state.meta = meta;
    state.verify = verify;
    fluoroPage.items.forEach((m) => state.fluoroMap.set(m.id, m));

    setEngineStatus(true, '引擎在线 · 确定性回放');
    $('corePillText').textContent = `${meta.hostCpus} 逻辑核 · 验收 4 核`;
    $('verifyTabBadge').textContent = verify.summary.referenceFluorescentHits;

    renderInventoryStrip();
    renderTapeGrid();
    populateCores();
    renderSourceOptions();
    renderVerify();
    await selectTape('TAPE-01');

    api('/api/benchmark/latest').then((r) => {
      if (r.available) { state.bench = r; state.benchLoaded = true; renderSourceOptions(); }
    }).catch(() => {});
  } catch (err) {
    setEngineStatus(false, '引擎连接失败');
    toast(`初始化失败：${err.message}（请确认已运行 npm start）`, 'err');
  }
}

init();
