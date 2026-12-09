import { parentPort } from 'node:worker_threads';
import { buildCatalog } from '../src/inventory.js';
import { runShard } from '../src/replay.js';

// Each worker builds the same deterministic compact catalog itself (no large transfer).
const catalog = buildCatalog();

parentPort.on('message', (msg) => {
  const { taskId, seed, rounds, startRound = 0 } = msg;
  const started = process.hrtime.bigint();
  const result = runShard({
    seed,
    rounds,
    startRound,
    kind: catalog.kind,
    itemId: catalog.itemId,
  });
  const ended = process.hrtime.bigint();
  const elapsedMs = Number(ended - started) / 1e6;

  // Transfer the count buffer so the main thread merges without copying.
  parentPort.postMessage(
    {
      taskId,
      rounds: result.rounds,
      elapsedMs,
      hits: result.hits,
      counts: result.counts,
      workerSeed: seed,
    },
    [result.counts.buffer],
  );
});
