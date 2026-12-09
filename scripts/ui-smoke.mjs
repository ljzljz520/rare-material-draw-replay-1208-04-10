// Frontend DOM smoke test using jsdom (installed in isolated /tmp/ui-smoke).
// Loads the real index.html, wires the browser globals to this Node process, points
// fetch at the running server on :8787, then imports the real web/js/app.js and drives
// the main user flows. This is a scratch verification harness, not part of the product.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const requireFromScratch = createRequire('/tmp/ui-smoke/package.json');
const { JSDOM, VirtualConsole } = requireFromScratch('jsdom');

const BASE = 'http://127.0.0.1:8787';
const html = readFileSync('/workspace/web/index.html', 'utf8');

const consoleErrors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (err) => {
  const msg = err?.message || String(err);
  if (!msg.includes('Not implemented: window.scrollTo')) consoleErrors.push(msg);
});

const dom = new JSDOM(html, { url: `${BASE}/`, virtualConsole });
const { window } = dom;
window.scrollTo = () => {};

globalThis.window = window;
globalThis.document = window.document;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

const nodeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  return nodeFetch(new URL(url, BASE).toString(), init);
};

const failures = [];
function check(name, cond, extra = '') {
  if (cond) {
    console.log(`  PASS  ${name}`);
  } else {
    failures.push(`${name} ${extra}`);
    console.error(`  FAIL  ${name} ${extra}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, { timeout = 10000, label = 'condition' } = {}) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { last = fn(); if (last) return last; } catch { /* retry */ }
    await sleep(60);
  }
  throw new Error(`waitFor timed out: ${label}; last=${String(last)}`);
}
function click(el) {
  if (!el) throw new Error('click target missing');
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}
function type(el, value, evt = 'input') {
  el.value = value;
  el.dispatchEvent(new window.Event(evt, { bubbles: true }));
}

try {
  console.log('— boot / tapes view —');
  await import('/workspace/web/js/app.js');

  await waitFor(() => document.querySelectorAll('#tapeGrid .tape-card').length === 4, { label: '4 tape cards' });
  check('engine status online', document.getElementById('engineStatus').textContent.includes('在线'));
  check('inventory strip has 5 stat cards', document.querySelectorAll('#inventoryStrip .stat-card').length === 5);
  check('verify tab badge shows 7', document.getElementById('verifyTabBadge').textContent === '7');

  await waitFor(() => document.querySelector('#tapeWorkspace .recon-banner.ok'), { label: 'TAPE-01 recon ok' });
  await waitFor(() => document.querySelectorAll('#tapeLedger table tbody tr').length === 3, { label: 'TAPE-01 3 hit rows' });
  check('TAPE-01 timeline has 3 markers', document.querySelectorAll('#tapeWorkspace .tl-marker').length === 3);
  check('TAPE-01 first hit is YG-010 at round 1251', document.querySelector('#tapeLedger tbody tr').textContent.includes('YG-010') && document.querySelector('#tapeLedger tbody tr').textContent.includes('1251'));

  console.log('— ledger scope toggle —');
  click(document.querySelector('[data-scope="all"]'));
  await waitFor(() => document.querySelectorAll('#tapeLedger table tbody tr').length === 7, { label: 'all-tapes 7 rows' });
  check('all-tapes ledger shows tape column', !!document.querySelector('#tapeLedger thead th'));
  check('all-tapes ledger contains TAPE-04? no (0 hits) but TAPE-01/02/03',
    document.getElementById('tapeLedger').textContent.includes('TAPE-03'));

  console.log('— short tape TAPE-04 —');
  click(document.querySelector('[data-tape="TAPE-04"]'));
  await waitFor(() => document.querySelector('#tapeWorkspace .notice-banner'), { label: 'short notice' });
  check('short tape shows zero-hit empty state', !!document.querySelector('#tapeLedger .empty-state'));
  check('short timeline empty label', document.querySelector('.timeline-empty')?.textContent.includes('0 次荧光命中'));
  check('notice explains eligibility is intrinsic', document.querySelector('.notice-banner')?.textContent.includes('固有登记属性'));

  console.log('— jump to eligible materials —');
  click(document.querySelector('[data-action="goto-eligible"]'));
  await waitFor(() => document.querySelectorAll('#matTbody .link-id').length === 12, { label: '12 eligible rows' });
  check('materials source is all-tapes', document.getElementById('matSource').value === 'all-tapes');
  check('eligibility filter set to eligible', document.getElementById('matElig').value === 'eligible');
  check('all 12 rows carry qualified badge', document.querySelectorAll('#matTbody .badge-eligible').length === 12);
  check('7 rows show hit count 1 and 5 show 0',
    document.querySelectorAll('#matTbody .hit-count-cell:not(.zero)').length === 7 &&
    document.querySelectorAll('#matTbody .hit-count-cell.zero').length === 5);

  console.log('— reset + search —');
  click(document.getElementById('matResetBtn'));
  await waitFor(() => document.querySelectorAll('#matTbody .link-id').length === 50, { label: 'reset page 50 rows' });
  check('pagination totals 100,012', document.getElementById('matPagination').textContent.includes('100,012'));
  type(document.getElementById('matQ'), 'YG-010');
  click(document.getElementById('matSearchBtn'));
  await waitFor(() => document.querySelector('#matTbody .link-id')?.textContent === 'YG-010', { label: 'search YG-010 one row' });
  check('search result is YG-010', document.querySelector('#matTbody .link-id').textContent === 'YG-010');

  console.log('— original drawer —');
  click(document.querySelector('#matTbody [data-item="YG-010"]'));
  await waitFor(() => document.getElementById('drawer').classList.contains('open'), { label: 'drawer open' });
  await waitFor(() => document.getElementById('drawerBody').textContent.includes('YG-CERT-2026-010'), { label: 'cert in drawer' });
  check('drawer title YG-010', document.getElementById('drawerTitle').textContent === 'YG-010');
  check('drawer lists TAPE-01 round 1251 event', document.getElementById('drawerBody').textContent.includes('TAPE-01') && document.getElementById('drawerBody').textContent.includes('1251'));
  check('drawer shows benchmark hit count chip', document.getElementById('drawerBody').textContent.includes('8M压力'));
  click(document.getElementById('drawerClose'));
  await waitFor(() => !document.getElementById('drawer').classList.contains('open'), { label: 'drawer close' });

  console.log('— benchmark tab —');
  click(document.querySelector('.tab[data-tab="bench"]'));
  await waitFor(() => document.querySelectorAll('#benchTbody tr').length > 100, { label: 'bench hit rows' });
  check('4 core cards rendered', document.querySelectorAll('.core-card').length === 4);
  check('12 fluorescent distribution rows', document.querySelectorAll('#benchDist .dist-row').length === 12);
  check('hero shows PASS', document.getElementById('benchResult').textContent.includes('PASS 达标'));
  const benchChip = document.getElementById('benchCountChip').textContent;
  check('bench count chip reports ~970', /筛选结果\s*9\d\d\s*\/\s*9\d\d/.test(benchChip), benchChip);

  console.log('— bench result filtering —');
  type(document.getElementById('benchQ'), 'YG-008');
  await waitFor(() => {
    const rows = document.querySelectorAll('#benchTbody tr');
    return rows.length > 0 && [...rows].every((r) => r.textContent.includes('YG-008'));
  }, { label: 'filtered bench rows YG-008' });
  const filteredCount = document.querySelectorAll('#benchTbody tr').length;
  check('all filtered bench rows are YG-008', filteredCount > 50, `count=${filteredCount}`);
  click(document.getElementById('benchFilterReset'));
  await waitFor(() => document.getElementById('benchCountChip').textContent.includes('970 / 970'), { label: 'bench filter reset' });
  check('reset renders the capped first 600 rows', document.querySelectorAll('#benchTbody tr').length === 600);

  console.log('— bench row -> drawer —');
  click(document.querySelector('#benchTbody [data-item]'));
  await waitFor(() => document.getElementById('drawer').classList.contains('open'), { label: 'bench drawer' });
  check('drawer opened for a fluorescent original', document.getElementById('drawerTitle').textContent.startsWith('YG-'));
  click(document.getElementById('drawerClose'));
  await sleep(300);

  console.log('— custom tape —');
  click(document.querySelector('.tab[data-tab="tapes"]'));
  await sleep(200);
  type(document.getElementById('customSeed'), '12345');
  type(document.getElementById('customRounds'), '1000000');
  click(document.getElementById('customRunBtn'));
  await waitFor(() => document.querySelector('#customResult .chip-row') !== null, { timeout: 15000, label: 'custom result' });
  check('custom result reports hits chip', document.getElementById('customResult').textContent.includes('荧光命中'));
  await waitFor(() => document.querySelector('#matSource option[value^="custom:"]') !== null, { label: 'custom source option' });
  check('custom source registered in materials selector', !!document.querySelector('#matSource option[value^="custom:"]'));
  click(document.querySelector('[data-action="custom-to-materials"]'));
  await waitFor(() => document.getElementById('matTableMeta').textContent.includes('自定义带'), { label: 'materials on custom source' });
  await sleep(300);
  const customRowCount = document.querySelectorAll('#matTbody tr').length;
  const customLinkCount = document.querySelectorAll('#matTbody .link-id').length;
  check('custom source table loads 50 rows', customRowCount === 50 && customLinkCount === 50,
    `rows=${customRowCount} links=${customLinkCount} meta="${document.getElementById('matTableMeta').textContent.slice(0, 160)}" tbodyHead="${document.getElementById('matTbody').textContent.slice(0, 80)}"`);

  console.log('— verify tab —');
  click(document.querySelector('.tab[data-tab="verify"]'));
  await waitFor(() => document.querySelector('#view-verify .verify-pass-title')?.textContent.includes('验收核对通过'), { label: 'verify pass hero' });
  check('6 checklist items all pass', document.querySelectorAll('#view-verify .check-icon.pass').length === 6);
  check('origin ledger has 7 hit rows', document.querySelectorAll('#view-verify .panel .data-table tbody tr').length >= 11);
  check('7/7 trace badge visible', document.getElementById('view-verify').textContent.includes('7 / 7 溯源通过'));
  click(document.getElementById('verifyRefreshBtn'));
  await waitFor(() => document.getElementById('verifyRefreshBtn') && !document.getElementById('verifyRefreshBtn').disabled, { timeout: 15000, label: 'verify refresh done' });
  check('verify refresh re-rendered pass', document.querySelector('.verify-pass-title').textContent.includes('验收核对通过'));

  console.log('\n— jsdom errors —');
  if (consoleErrors.length) {
    for (const e of consoleErrors.slice(0, 10)) console.error('JSDOM ERROR:', e);
    failures.push(`${consoleErrors.length} jsdom errors`);
  } else {
    console.log('  PASS  no unexpected jsdom errors');
  }
} catch (err) {
  failures.push(`harness exception: ${err.stack || err.message}`);
  console.error(err);
}

if (failures.length) {
  console.error(`\nUI SMOKE FAILED: ${failures.length} issue(s)`);
  process.exit(1);
}
console.log('\nUI SMOKE ALL CHECKS PASSED');
process.exit(0);
