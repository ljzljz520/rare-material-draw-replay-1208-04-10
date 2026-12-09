#!/usr/bin/env node
// CLI performance proof: 4 cores x 8,000,000 replay rounds, must finish within 4s.
import { runBulkBenchmark } from '../src/bench-runner.js';

const rounds = Number(process.env.ROUNDS ?? 8_000_000);
const cores = Number(process.env.CORES ?? 4);
const deadlineMs = Number(process.env.DEADLINE_MS ?? 4000);

const report = await runBulkBenchmark({ rounds, cores, deadlineMs });

console.log('════════════════ 四核回放基准 ════════════════');
console.log(`目标轮次      : ${report.rounds.toLocaleString('en-US')}`);
console.log(`使用核数      : ${report.cores} (宿主逻辑核 ${report.hostCpus})`);
console.log(`墙钟耗时      : ${report.wallMs.toFixed(1)} ms  (上限 ${report.deadlineMs} ms)`);
console.log(`总吞吐        : ${report.throughput.toLocaleString('en-US')} 轮/秒`);
console.log(`荧光命中      : ${report.fluorescentHits} 次 / 涉及 ${report.distinctFluorescent} 件荧光原件`);
console.log(`普通料命中    : ${report.ordinaryHits.toLocaleString('en-US')} 次`);
console.log('──────────────── 分核明细 ────────────────');
for (const s of report.shards) {
  console.log(
    `核 ${s.core}: ${s.rounds.toLocaleString('en-US')} 轮 · ${s.elapsedMs.toFixed(1)} ms · ` +
      `${s.throughput.toLocaleString('en-US')} 轮/秒 · 荧光 ${s.fluorescentHits}`,
  );
}
console.log('──────────────── 前 10 条荧光命中 ────────────────');
for (const h of report.hits.slice(0, 10)) {
  console.log(`  round ${String(h.round).padStart(7)}  ${h.itemId}  slot=${h.index}  u=${h.u.toFixed(8)}`);
}
console.log(`结果          : ${report.passed ? 'PASS ✓ 4 秒内完成' : 'FAIL ✗ 超过 4 秒'}`);

process.exit(report.passed ? 0 : 1);
