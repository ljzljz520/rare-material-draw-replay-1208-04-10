// Server-side replay service: owns the canonical inventory, caches tape replays and
// source count arrays, and provides filtered material queries + original-record detail.

import { buildInventory } from './inventory.js';
import { TAPES, getTape } from './tape-store.js';
import { replayTape, sumCounts } from './replay.js';
import { runBulkBenchmark } from './bench-runner.js';

export const inventory = buildInventory();
export const catalog = inventory.catalog;

const tapeReplays = new Map();

export function getTapeReplay(id) {
  if (!tapeReplays.has(id)) {
    const tape = getTape(id);
    if (!tape) throw new Error(`unknown tape: ${id}`);
    tapeReplays.set(id, replayTape(tape, catalog));
  }
  return tapeReplays.get(id);
}

let allTapeCountsCache = null;
export function getAllTapeCounts() {
  if (!allTapeCountsCache) {
    allTapeCountsCache = sumCounts(TAPES.map((t) => getTapeReplay(t.id).counts));
  }
  return allTapeCountsCache;
}

const customReplays = new Map();

export function runCustomReplay({ seed, rounds }) {
  const s = Number(seed);
  const r = Number(rounds);
  if (!Number.isInteger(s) || s < 0 || s > 0xffffffff) {
    throw new Error('seed must be a uint32 integer');
  }
  if (!Number.isInteger(r) || r < 1 || r > 5_000_000) {
    throw new Error('rounds must be an integer between 1 and 5,000,000');
  }
  const key = `custom:${s >>> 0}:${r}`;
  if (!customReplays.has(key)) {
    const replay = replayTape({ id: 'CUSTOM', seed: s >>> 0, rounds: r }, catalog);
    customReplays.set(key, { key, seed: s >>> 0, rounds: r, replay });
    if (customReplays.size > 24) {
      const oldest = customReplays.keys().next().value;
      customReplays.delete(oldest);
    }
  }
  return customReplays.get(key);
}

let benchmarkCache = null;

export async function runBenchmark({ rounds = 8_000_000, cores = 4 } = {}) {
  const r = Number(rounds);
  const c = Number(cores);
  if (!Number.isInteger(r) || r < 1000 || r > 32_000_000) {
    throw new Error('rounds must be an integer between 1,000 and 32,000,000');
  }
  if (!Number.isInteger(c) || c < 1 || c > 16) {
    throw new Error('cores must be an integer between 1 and 16');
  }
  const report = await runBulkBenchmark({ rounds: r, cores: c });
  benchmarkCache = report;
  return report;
}

export function getLatestBenchmark() {
  return benchmarkCache;
}

// Resolve a UI source key to its count array and label.
export function resolveSource(source) {
  const key = source || 'all-tapes';
  if (key === 'all-tapes') {
    return { key, label: '四段随机带合计', counts: getAllTapeCounts() };
  }
  if (key.startsWith('tape:')) {
    const id = key.slice(5);
    const tape = getTape(id);
    if (!tape) return null;
    return { key, label: tape.name, counts: getTapeReplay(id).counts };
  }
  if (key === 'benchmark') {
    if (!benchmarkCache) return null;
    return { key, label: `四核压力回放 ${benchmarkCache.rounds.toLocaleString('en-US')} 轮`, counts: benchmarkCache.counts };
  }
  if (key.startsWith('custom:')) {
    const entry = customReplays.get(key);
    if (!entry) return null;
    return { key, label: `自定义带 seed=${entry.seed} × ${entry.rounds.toLocaleString('en-US')} 轮`, counts: entry.replay.counts };
  }
  return null;
}

export function queryMaterials({ source = 'all-tapes', q = '', elig = 'all', hit = 'all', hitMin = 0, page = 1, pageSize = 20 } = {}) {
  const src = resolveSource(source);
  if (!src) {
    const err = new Error(`unknown or unavailable source: ${source}`);
    err.statusCode = 400;
    throw err;
  }

  const pageNum = Math.max(1, Math.floor(Number(page) || 1));
  const size = Math.min(200, Math.max(1, Math.floor(Number(pageSize) || 20)));
  const minHits = Math.max(0, Math.floor(Number(hitMin) || 0));
  const query = String(q || '').trim().toLowerCase();

  const indices = [];
  for (let i = 0; i < catalog.total; i++) {
    const rec = inventory.items[i];
    if (elig === 'eligible' && rec.kind !== 'fluorescent') continue;
    if (elig === 'ordinary' && rec.kind !== 'ordinary') continue;
    const count = src.counts[i];
    if (hit === 'yes' && count === 0) continue;
    if (hit === 'no' && count > 0) continue;
    if (minHits > 0 && count < minHits) continue;
    if (query) {
      const haystack = `${rec.id} ${rec.name} ${rec.batch} ${rec.zone} ${rec.qualification} ${rec.kindLabel}`.toLowerCase();
      if (!haystack.includes(query)) continue;
    }
    indices.push(i);
  }

  const total = indices.length;
  const start = (pageNum - 1) * size;
  const pageIndices = indices.slice(start, start + size);
  const items = pageIndices.map((i) => ({ ...inventory.items[i], hitCount: src.counts[i] }));

  return { source: src.key, sourceLabel: src.label, page: pageNum, pageSize: size, total, items };
}

// Original-record drawer payload: full registry record plus every known hit event.
export function materialDetail(id) {
  const record = inventory.byId.get(id);
  if (!record) return null;
  const idx = record.slot;

  const tapeHits = [];
  const countsBySource = { 'all-tapes': getAllTapeCounts()[idx] };
  for (const tape of TAPES) {
    const replay = getTapeReplay(tape.id);
    countsBySource[`tape:${tape.id}`] = replay.counts[idx];
    for (const ev of replay.events) {
      if (ev[1] === idx) {
        const rich = replay.hits.find((h) => h.round === ev[0] && h.index === idx);
        tapeHits.push({
          source: tape.id,
          sourceName: tape.name,
          round: ev[0],
          u: rich ? rich.u : null,
          fluorescent: record.kind === 'fluorescent',
        });
      }
    }
  }

  const benchmarkHits = [];
  if (benchmarkCache) {
    countsBySource.benchmark = benchmarkCache.counts[idx];
    for (const h of benchmarkCache.hits) {
      if (h.itemId === id) {
        benchmarkHits.push({ round: h.round, u: h.u, core: shardOfRound(h.round, benchmarkCache) });
      }
    }
  } else {
    countsBySource.benchmark = null;
  }

  const customHits = [];
  for (const entry of customReplays.values()) {
    countsBySource[entry.key] = entry.replay.counts[idx];
    for (const ev of entry.replay.events) {
      if (ev[1] === idx) {
        const rich = entry.replay.hits.find((h) => h.round === ev[0] && h.index === idx);
        customHits.push({ source: entry.key, seed: entry.seed, rounds: entry.rounds, round: ev[0], u: rich ? rich.u : null });
      }
    }
  }

  return { record, countsBySource, tapeHits, benchmarkHits, customHits };
}

function shardOfRound(round, report) {
  let cursor = 0;
  for (const s of report.shards) {
    cursor += s.rounds;
    if (round <= cursor) return s.core;
  }
  return null;
}
