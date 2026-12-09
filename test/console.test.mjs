import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog, buildInventory, DEFAULT_ORDINARY, DEFAULT_FLUORESCENT } from '../src/inventory.js';
import { mulberry32, indexFromUint32 } from '../src/rng.js';
import { runShard, replayTape, reconcileTape } from '../src/replay.js';
import { TAPE_REFERENCE, TAPES } from '../src/tape-store.js';
import { verifyAll } from '../src/verify.js';
import { runBulkBenchmark } from '../src/bench-runner.js';

describe('random primitives', () => {
  test('mulberry32 is deterministic per seed', () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    const sa = Array.from({ length: 32 }, () => a());
    const sb = Array.from({ length: 32 }, () => b());
    assert.deepEqual(sa, sb);
    const c = mulberry32(999);
    assert.notDeepEqual(sa.slice(0, 8), Array.from({ length: 8 }, () => c()));
  });

  test('indexFromUint32 stays in range and matches slot mapping', () => {
    const n = 100012;
    const rng = mulberry32(7);
    for (let i = 0; i < 10000; i++) {
      const u = rng();
      const idx = indexFromUint32(u, n);
      assert.ok(Number.isInteger(idx) && idx >= 0 && idx < n);
    }
    assert.equal(indexFromUint32(0xffffffff, n), n - 1);
    assert.equal(indexFromUint32(0, n), 0);
  });
});

describe('mixed inventory', () => {
  const catalog = buildCatalog();

  test('contains exactly 100,000 ordinary + 12 fluorescent = 100,012 slots', () => {
    assert.equal(catalog.ordinaryCount, DEFAULT_ORDINARY);
    assert.equal(catalog.fluorescentCount, DEFAULT_FLUORESCENT);
    assert.equal(catalog.total, 100012);
    let fluoroSlots = 0;
    for (const v of catalog.kind) if (v === 1) fluoroSlots++;
    assert.equal(fluoroSlots, 12);
    assert.equal(catalog.itemId.length, 100012);
  });

  test('fluorescent items are YG-001..YG-012 at distinct slots and ordinary ids are PT-######', () => {
    const ids = catalog.fluorescent.map((f) => f.id).sort();
    assert.deepEqual(ids, Array.from({ length: 12 }, (_, i) => `YG-${String(i + 1).padStart(3, '0')}`));
    const slots = new Set(catalog.fluorescent.map((f) => f.slot));
    assert.equal(slots.size, 12);
    for (let i = 0; i < catalog.total; i++) {
      if (catalog.kind[i] === 1) assert.ok(catalog.itemId[i].startsWith('YG-'));
      else assert.match(catalog.itemId[i], /^PT-\d{6}$/);
    }
    assert.equal(catalog.itemId[0] === 'PT-000001' || catalog.kind[0] === 1, true);
  });

  test('placement is reproducible from the seed', () => {
    const again = buildCatalog();
    assert.deepEqual([...again.kind], [...catalog.kind]);
    assert.deepEqual(again.fluorescent.map((f) => f.slot), catalog.fluorescent.map((f) => f.slot));
  });

  test('all 12 fluorescent records carry intrinsic eligibility regardless of hits', () => {
    const inventory = buildInventory(catalog);
    const fluoro = inventory.items.filter((r) => r.kind === 'fluorescent');
    assert.equal(fluoro.length, 12);
    assert.ok(fluoro.every((r) => r.eligible === true && r.qualificationCode));
    const ordinary = inventory.items.filter((r) => r.kind === 'ordinary');
    assert.ok(ordinary.every((r) => r.eligible === false));
  });
});

describe('four shipped tapes — seven hit acceptance', () => {
  const catalog = buildCatalog();

  test('reference set has exactly four tapes and 3+2+2+0 = 7 hits', () => {
    assert.equal(TAPES.length, 4);
    assert.deepEqual(TAPES.map((t) => t.id), ['TAPE-01', 'TAPE-02', 'TAPE-03', 'TAPE-04']);
    const counts = TAPES.map((t) => t.referenceHits.length);
    assert.deepEqual(counts, [3, 2, 2, 0]);
    assert.equal(TAPE_REFERENCE.invariants.totalReferenceFluorescentHits, 7);
    assert.equal(TAPE_REFERENCE.invariants.shortTapeId, 'TAPE-04');
    assert.equal(TAPE_REFERENCE.invariants.shortTapeRounds, 96);
  });

  test('all seven reference hits resolve to real fluorescent original items', () => {
    const all = TAPES.flatMap((t) => t.referenceHits.map((h) => ({ tape: t.id, ...h })));
    assert.equal(all.length, 7);
    const itemIds = new Set();
    for (const h of all) {
      const slot = catalog.itemId.indexOf(h.itemId);
      assert.ok(slot >= 0, `${h.itemId} missing from catalog`);
      assert.equal(catalog.kind[slot], 1, `${h.itemId} is not fluorescent`);
      assert.equal(catalog.itemId[h.slot], h.itemId);
      assert.ok(h.round >= 1 && h.round <= TAPES.find((t) => t.id === h.tape).rounds);
      itemIds.add(h.itemId);
    }
    assert.equal(itemIds.size, 7, 'seven hits should map to seven distinct originals');
  });

  test('fresh replay reproduces every reference hit with zero extras', () => {
    for (const tape of TAPES) {
      const replay = replayTape(tape, catalog);
      const rec = reconcileTape(tape, replay, catalog);
      assert.equal(rec.referenceCount, tape.referenceHits.length, `${tape.id} ref count`);
      assert.equal(rec.replayCount, tape.referenceHits.length, `${tape.id} replay count`);
      assert.equal(rec.matchedCount, tape.referenceHits.length, `${tape.id} matched`);
      assert.equal(rec.extraCount, 0, `${tape.id} extra reports`);
      assert.equal(rec.missingCount, 0, `${tape.id} missing reports`);
      assert.equal(rec.allTraceable, true, `${tape.id} traceability`);
      assert.equal(rec.exactMatch, true, `${tape.id} exact match`);
    }
  });

  test('TAPE-04 is a zero-hit short session while all fluorescent stay eligible', () => {
    const short = TAPES.find((t) => t.id === 'TAPE-04');
    const replay = runShard({ seed: short.seed, rounds: short.rounds, kind: catalog.kind, itemId: catalog.itemId });
    assert.equal(short.rounds, 96);
    assert.equal(replay.hits.length, 0);
    const inventory = buildInventory(catalog);
    const eligible = inventory.items.filter((r) => r.kind === 'fluorescent' && r.eligible);
    assert.equal(eligible.length, 12);
  });

  test('verifyAll() passes the complete acceptance report', () => {
    const report = verifyAll();
    assert.equal(report.passed, true);
    assert.equal(report.summary.referenceFluorescentHits, 7);
    assert.equal(report.summary.replayFluorescentHits, 7);
    assert.equal(report.summary.traceableOriginals, 7);
    assert.equal(report.summary.extraReports, 0);
    assert.equal(report.summary.missingReports, 0);
    assert.equal(report.summary.shortTapeHits, 0);
    assert.equal(report.summary.eligibleFluorescentCount, 12);
  });
});

describe('four-core 8M round performance', () => {
  test('8,000,000 rounds on 4 workers finish within 4000ms and counts are consistent', async () => {
    const report = await runBulkBenchmark({ rounds: 8_000_000, cores: 4, deadlineMs: 4000 });
    assert.equal(report.rounds, 8_000_000);
    assert.equal(report.cores, 4);
    assert.equal(report.shards.length, 4);
    assert.ok(report.wallMs < 4000, `wall ${report.wallMs}ms exceeds 4000ms`);
    assert.equal(report.passed, true);
    assert.equal(report.shards.reduce((n, s) => n + s.rounds, 0), 8_000_000);

    const catalog = buildCatalog();
    let countedFluoro = 0;
    for (let i = 0; i < catalog.total; i++) {
      if (catalog.kind[i] === 1) countedFluoro += report.counts[i];
    }
    assert.equal(countedFluoro, report.fluorescentHits);
    const totalCounted = report.counts.reduce((a, b) => a + b, 0);
    assert.equal(totalCounted, 8_000_000);
    assert.ok(report.fluorescentHits > 500, '8M draws should yield hundreds of fluorescent hits');
    assert.ok(report.hits.every((h) => typeof h.core === 'number'));
  });
});
