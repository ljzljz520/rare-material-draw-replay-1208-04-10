import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const BASE = 'http://127.0.0.1:8799';
let child;

async function get(path) {
  const res = await fetch(`${BASE}${path}`);
  const json = await res.json();
  return { status: res.status, json };
}
async function post(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

describe('HTTP console end-to-end', () => {
  before(async () => {
    child = spawn(process.execPath, ['/workspace/server.js'], {
      env: { ...process.env, PORT: '8799', HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stderr.on('data', () => {});
    const deadline = Date.now() + 15000;
    for (;;) {
      try {
        const r = await fetch(`${BASE}/api/health`);
        if (r.ok) break;
      } catch { /* not up yet */ }
      if (Date.now() > deadline) throw new Error('test server did not start');
      await new Promise((r) => setTimeout(r, 200));
    }
  });

  after(async () => {
    if (child) {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.on('exit', resolve));
    }
  });

  test('static console shell is served', async () => {
    const res = await fetch(`${BASE}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('稀有材质抽查回放台'));
    assert.ok(html.includes('/js/app.js'));
    const app = await fetch(`${BASE}/js/app.js`);
    assert.equal(app.status, 200);
  });

  test('/api/verify reports exactly seven traceable hits with no extras', async () => {
    const { json: v } = await get('/api/verify');
    assert.equal(v.passed, true);
    assert.equal(v.summary.referenceFluorescentHits, 7);
    assert.equal(v.summary.replayFluorescentHits, 7);
    assert.equal(v.summary.traceableOriginals, 7);
    assert.equal(v.summary.extraReports, 0);
    assert.equal(v.summary.missingReports, 0);
    assert.equal(v.summary.shortTapeHits, 0);
    assert.equal(v.summary.eligibleFluorescentCount, 12);
    for (const o of v.originTrace) {
      assert.equal(o.found, true);
      assert.equal(o.kind, 'fluorescent');
      assert.equal(o.eligible, true);
    }
  });

  test('tape replay endpoint reconciles each tape', async () => {
    for (const id of ['TAPE-01', 'TAPE-02', 'TAPE-03', 'TAPE-04']) {
      const { json } = await get(`/api/tape/${id}`);
      assert.equal(json.reconciliation.exactMatch, true, id);
      assert.equal(json.reconciliation.allTraceable, true, id);
      assert.equal(json.replay.hitCount, json.tape.referenceHitCount, id);
    }
  });

  test('materials filter exposes all 12 qualified fluorescent items and per-source counts', async () => {
    const { json } = await get('/api/materials?elig=eligible&source=all-tapes&pageSize=50');
    assert.equal(json.total, 12);
    assert.ok(json.items.every((m) => m.eligible === true));
    const withHits = json.items.filter((m) => m.hitCount > 0);
    assert.equal(withHits.length, 7);
    const zeroHit = json.items.filter((m) => m.hitCount === 0);
    assert.equal(zeroHit.length, 5);
    assert.ok(zeroHit.every((m) => m.eligible));
  });

  test('material detail returns original record and hit events', async () => {
    const { json } = await get('/api/material/YG-010');
    assert.equal(json.record.id, 'YG-010');
    assert.equal(json.record.kind, 'fluorescent');
    assert.equal(json.record.eligible, true);
    assert.ok(json.tapeHits.some((h) => h.source === 'TAPE-01' && h.round === 1251));
  });

  test('benchmark API runs 8M/4 cores under 4s and returns filterable hits', async () => {
    const { status, json } = await post('/api/benchmark', { rounds: 8_000_000, cores: 4 });
    assert.equal(status, 200);
    assert.equal(json.passed, true);
    assert.ok(json.wallMs < 4000);
    assert.equal(json.cores, 4);
    assert.equal(json.shards.length, 4);
    assert.equal(json.hits.length, json.fluorescentHits);
    assert.ok(json.hits.every((h) => h.core >= 1 && h.core <= 4));
    assert.ok(!('counts' in json), 'count arrays must not be serialized');
  });

  test('custom replay accepts a seed and returns hits with a source key', async () => {
    const { json } = await post('/api/replay-custom', { seed: 4242, rounds: 20000 });
    assert.match(json.source, /^custom:4242:20000$/);
    assert.equal(json.rounds, 20000);
    assert.ok(Array.isArray(json.hits));
    const { json: mat } = await get(`/api/materials?source=${encodeURIComponent(json.source)}&elig=eligible&pageSize=50`);
    assert.equal(mat.total, 12);
  });

  test('invalid source returns 400', async () => {
    const { status } = await get('/api/materials?source=nope');
    assert.equal(status, 400);
  });
});
