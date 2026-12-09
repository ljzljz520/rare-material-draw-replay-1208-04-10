#!/usr/bin/env node
// Calibrates the four shipped random replay tapes.
//
// Each tape is a deterministic seeded stream of draw rounds over the fixed mixed
// catalog (100,000 ordinary + 12 fluorescent, fixed placement seed). We search for
// seeds whose genuine PRNG output yields the planned fluorescent-hit counts, then
// freeze those hit events as the tape's official reference record.
//
// Constraints for the shipped set:
//   TAPE-01..03 carry 3 + 2 + 2 = 7 fluorescent hits total, each on a distinct
//   original fluorescent item; TAPE-04 is a 96-round short session with 0 hits.
// The generated data/tape-reference.json is the single source of truth consumed by
// the server, the verify CLI and the UI reconciliation.

import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog } from '../src/inventory.js';
import { runShard } from '../src/replay.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const catalog = buildCatalog();

const PLAN = [
  {
    id: 'TAPE-01',
    name: '一号带 · 晨光抽检',
    description: '晨间开市后的首轮随机抽查带，轮次较长，用于常规命中核对。',
    rounds: 18000,
    targetHits: 3,
    seedBase: 1_010_001,
  },
  {
    id: 'TAPE-02',
    name: '二号带 · 午间复核',
    description: '午间复核段随机带，交叉复核上午的混放抽样结果。',
    rounds: 22000,
    targetHits: 2,
    seedBase: 2_020_002,
  },
  {
    id: 'TAPE-03',
    name: '三号带 · 夜场普查',
    description: '夜场普查段随机带，覆盖完整库位映射的长轮次回放。',
    rounds: 26000,
    targetHits: 2,
    seedBase: 3_030_003,
  },
  {
    id: 'TAPE-04',
    name: '四号带 · 短场快检',
    description: '96 轮短场快检带。本场未命中荧光料，但荧光料资格由登记档案认定。',
    rounds: 96,
    targetHits: 0,
    seedBase: 4_040_004,
  },
];

const usedItemIds = new Set();
const tapes = [];

for (const plan of PLAN) {
  let chosen = null;
  let attempts = 0;
  const maxAttempts = 200_000;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    attempts++;
    const seed = (plan.seedBase + attempt) >>> 0;
    const result = runShard({ seed, rounds: plan.rounds, kind: catalog.kind, itemId: catalog.itemId });
    const itemIds = result.hits.map((h) => h.itemId);

    if (result.hits.length !== plan.targetHits) continue;
    if (new Set(itemIds).size !== itemIds.length) continue; // distinct originals within tape
    if (itemIds.some((id) => usedItemIds.has(id))) continue; // distinct across the whole set

    chosen = { seed, hits: result.hits, attempts };
    break;
  }

  if (!chosen) {
    throw new Error(`calibration failed for ${plan.id}: no seed satisfied constraints after ${maxAttempts}`);
  }

  for (const h of chosen.hits) usedItemIds.add(h.itemId);

  const referenceHits = chosen.hits.map((h) => ({
    round: h.round,
    itemId: h.itemId,
    slot: h.index,
    u: Number(h.u.toFixed(12)),
  }));

  tapes.push({
    id: plan.id,
    name: plan.name,
    description: plan.description,
    rounds: plan.rounds,
    seed: chosen.seed,
    calibrationAttempts: chosen.attempts,
    referenceHitCount: referenceHits.length,
    referenceHits,
  });

  console.log(
    `${plan.id} seed=${chosen.seed} attempts=${chosen.attempts} rounds=${plan.rounds} ` +
      `referenceHits=${referenceHits.length} -> ${referenceHits.map((h) => `${h.round}:${h.itemId}`).join(', ') || '(none)'}`,
  );
}

const totalHits = tapes.reduce((sum, t) => sum + t.referenceHitCount, 0);
const distinctItems = new Set(tapes.flatMap((t) => t.referenceHits.map((h) => h.itemId))).size;
console.log(`\nTOTAL reference fluorescent hits = ${totalHits} across ${distinctItems} distinct originals`);
if (totalHits !== 7 || distinctItems !== 7) {
  throw new Error(`calibration invariant violated: expected 7 hits / 7 items, got ${totalHits}/${distinctItems}`);
}

const payload = {
  schemaVersion: 1,
  generatedBy: 'scripts/calibrate-tapes.mjs',
  catalog: {
    ordinaryCount: catalog.ordinaryCount,
    fluorescentCount: catalog.fluorescentCount,
    total: catalog.total,
    placementSeed: catalog.placementSeed,
  },
  invariants: {
    totalReferenceFluorescentHits: totalHits,
    distinctReferenceOriginals: distinctItems,
    shortTapeId: 'TAPE-04',
    shortTapeRounds: 96,
    shortTapeHits: 0,
  },
  tapes,
};

const outPath = resolve(root, 'data/tape-reference.json');
writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
console.log(`wrote ${outPath}`);
