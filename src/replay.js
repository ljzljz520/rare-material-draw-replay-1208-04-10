// Replay engine: turns a seeded random tape into draw rounds against the mixed catalog.
// The same module runs in Node CLI, Node worker_threads, the HTTP server and the browser.

import { mulberry32, indexFromUint32 } from './rng.js';

// Hot shard loop. Deliberately allocation-light: only fluorescent hits allocate records,
// counts is a reusable Uint32Array over catalog slots.
export function runShard({ seed, rounds, startRound = 0, kind, itemId, counts = null }) {
  const n = kind.length;
  const counter = counts ?? new Uint32Array(n);
  const hits = [];
  const rng = mulberry32(seed >>> 0);

  for (let i = 0; i < rounds; i++) {
    const u32 = rng();
    const idx = indexFromUint32(u32, n);
    counter[idx]++;
    if (kind[idx] === 1) {
      hits.push({
        round: startRound + i + 1,
        index: idx,
        itemId: itemId[idx],
        u: u32 / 4294967296,
      });
    }
  }
  return { rounds, hits, counts: counter };
}

// Full tape replay at tape scale; keeps every round as a compact [round, index] tuple
// plus the fluorescent hit events and per-slot counts.
export function replayTape(tape, catalog) {
  const { kind, itemId } = catalog;
  const n = kind.length;
  const counts = new Uint32Array(n);
  const hits = [];
  const events = new Array(tape.rounds);
  const rng = mulberry32(tape.seed >>> 0);

  const t0 = performanceNow();
  for (let i = 0; i < tape.rounds; i++) {
    const u32 = rng();
    const idx = indexFromUint32(u32, n);
    counts[idx]++;
    events[i] = [i + 1, idx];
    if (kind[idx] === 1) {
      hits.push({ round: i + 1, index: idx, itemId: itemId[idx], u: u32 / 4294967296 });
    }
  }
  const elapsedMs = performanceNow() - t0;

  return {
    tapeId: tape.id,
    seed: tape.seed,
    rounds: tape.rounds,
    elapsedMs: Number(elapsedMs.toFixed(3)),
    hits,
    events,
    counts,
  };
}

function performanceNow() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function hitKey(hit) {
  return `${hit.round}@${hit.itemId}`;
}

// Independent reconciliation between the shipped reference record and a fresh replay.
// Also proves every reference hit resolves to a real fluorescent original item.
export function reconcileTape(tape, replay, catalog) {
  const reference = tape.referenceHits ?? [];
  const replayHits = replay.hits;

  const refKeys = new Set(reference.map(hitKey));
  const repKeys = new Set(replayHits.map(hitKey));

  const matched = [];
  const missing = [];
  for (const ref of reference) {
    const rep = replayHits.find((h) => h.round === ref.round && h.itemId === ref.itemId);
    if (rep) {
      matched.push({ reference: ref, replay: rep });
    } else {
      missing.push(ref);
    }
  }
  const extra = replayHits.filter((h) => !refKeys.has(hitKey(h)));

  const traceability = reference.map((ref) => {
    const idx = catalog.itemId.indexOf(ref.itemId);
    const exists = idx >= 0;
    const isFluorescent = exists && catalog.kind[idx] === 1;
    const roundMatches = Number.isInteger(ref.round) && ref.round >= 1 && ref.round <= tape.rounds;
    return {
      round: ref.round,
      itemId: ref.itemId,
      slot: exists ? idx : null,
      exists,
      isFluorescent,
      roundInTape: roundMatches,
      traceable: exists && isFluorescent && roundMatches,
    };
  });

  const allTraceable = traceability.every((t) => t.traceable);
  const exactMatch =
    reference.length === replayHits.length &&
    missing.length === 0 &&
    extra.length === 0 &&
    matched.length === reference.length;

  return {
    tapeId: tape.id,
    referenceCount: reference.length,
    replayCount: replayHits.length,
    matchedCount: matched.length,
    missingCount: missing.length,
    extraCount: extra.length,
    allTraceable,
    exactMatch,
    traceability,
    missing,
    extra,
  };
}

export function sumCounts(countArrays) {
  const out = new Uint32Array(countArrays[0]?.length ?? 0);
  for (const c of countArrays) {
    for (let i = 0; i < c.length; i++) out[i] += c[i];
  }
  return out;
}

// Aggregate hit records across multiple tape replays into the global ledger.
export function mergeTapeHits(tapeReplays) {
  const ledger = [];
  for (const r of tapeReplays) {
    for (const h of r.hits) ledger.push({ tapeId: r.tapeId, ...h });
  }
  ledger.sort((a, b) => (a.tapeId < b.tapeId ? -1 : a.tapeId > b.tapeId ? 1 : a.round - b.round));
  return ledger;
}
