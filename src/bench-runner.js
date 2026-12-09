// Four-core bulk replay runner built on worker_threads.
// Shards the round range evenly across N workers; each worker runs the same hot loop
// against the deterministic mixed catalog and returns hits + a transferred count array.

import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { sumCounts } from './replay.js';

const workerUrl = new URL('../workers/replay-worker.js', import.meta.url);

function runOneWorker(task) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const worker = new Worker(workerUrl, { type: 'module' });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.terminate().catch(() => {});
      reject(new Error(`worker ${task.taskId} timed out`));
    }, 30000);

    worker.on('message', (msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Resolve before terminating: terminate() can surface exit code 1 on some platforms.
      resolve(msg);
      worker.terminate().catch(() => {});
    });
    worker.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    worker.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`worker ${task.taskId} exited early with code ${code}`));
      }
    });
    worker.postMessage(task);
  });
}

export async function runBulkBenchmark({
  rounds = 8_000_000,
  cores = 4,
  baseSeed = 0x51f15e,
  deadlineMs = 4000,
} = {}) {
  const cpuCount = os.cpus().length;
  const effectiveCores = Math.max(1, Math.min(cores, cpuCount));
  const perShard = Math.floor(rounds / effectiveCores);
  const remainder = rounds - perShard * effectiveCores;

  const tasks = [];
  let cursor = 0;
  for (let c = 0; c < effectiveCores; c++) {
    const shardRounds = perShard + (c < remainder ? 1 : 0);
    tasks.push({
      taskId: c + 1,
      seed: (baseSeed + c * 0x9e3779b9) >>> 0,
      rounds: shardRounds,
      startRound: cursor,
    });
    cursor += shardRounds;
  }

  // Wall clock covers worker spawn, shard execution and result transfer/merge.
  const wallStart = performance.now();
  const shardResults = await Promise.all(tasks.map(runOneWorker));
  const wallMs = performance.now() - wallStart;

  shardResults.sort((a, b) => a.taskId - b.taskId);
  const counts = sumCounts(shardResults.map((s) => s.counts));
  const hits = shardResults.flatMap((s) => s.hits.map((h) => ({ ...h, core: s.taskId })));
  hits.sort((a, b) => a.round - b.round);

  const fluorescentHits = hits.length;
  const ordinaryHits = rounds - fluorescentHits;
  const distinctFluorescent = new Set(hits.map((h) => h.itemId)).size;

  const shards = shardResults.map((s) => ({
    core: s.taskId,
    rounds: s.rounds,
    elapsedMs: Number(s.elapsedMs.toFixed(3)),
    fluorescentHits: s.hits.length,
    throughput: Math.round(s.rounds / (s.elapsedMs / 1000)),
  }));

  return {
    rounds,
    cores: effectiveCores,
    hostCpus: cpuCount,
    wallMs: Number(wallMs.toFixed(3)),
    deadlineMs,
    passed: wallMs <= deadlineMs,
    throughput: Math.round(rounds / (wallMs / 1000)),
    fluorescentHits,
    ordinaryHits,
    distinctFluorescent,
    shards,
    hits,
    counts,
    ranAt: new Date().toISOString(),
  };
}
