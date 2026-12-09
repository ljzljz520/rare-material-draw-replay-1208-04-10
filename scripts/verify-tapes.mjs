#!/usr/bin/env node
// CLI acceptance check: replay the four shipped tapes and prove the seven reference
// fluorescent hits are exactly reproduced, each traceable to an original item.
import { verifyAll } from '../src/verify.js';

const report = verifyAll();
const s = report.summary;

console.log('════════════ 四段随机回放带 · 参考记录核对 ════════════');
console.log(`素材混放库    : ${s.ordinaryCount.toLocaleString('en-US')} 件普通料 + ${s.fluorescentCount} 件荧光料 = ${s.inventoryTotal.toLocaleString('en-US')} 件`);
console.log(`回放带数量    : ${s.tapeCount} 段`);
console.log(`参考荧光命中  : ${s.referenceFluorescentHits} 次`);
console.log(`回放荧光命中  : ${s.replayFluorescentHits} 次`);
console.log(`可查回原物    : ${s.traceableOriginals}/7  (涉及 ${s.distinctReferenceItems} 件不同荧光原件)`);
console.log(`增报 / 漏报   : ${s.extraReports} / ${s.missingReports}`);
console.log(`短场 ${s.shortTapeId} : ${s.shortTapeRounds} 轮，命中 ${s.shortTapeHits}；荧光资格登记 ${s.eligibleFluorescentCount}/${s.fluorescentCount} 仍为有资格`);
console.log('──────────────── 七条命中 · 原件溯源 ────────────────');
for (const o of report.originTrace) {
  const mark = o.found && o.kind === 'fluorescent' ? '✓' : '✗';
  console.log(
    `  ${mark} ${o.tapeId}  round ${String(o.round).padStart(5)}  →  ${o.itemId}  ` +
      `${o.record?.name ?? '(缺失)'}  [${o.record?.qualification ?? '无资格'}]`,
  );
}
console.log('──────────────── 分带核对 ────────────────');
for (const t of report.tapeReports) {
  const r = t.reconciliation;
  console.log(
    `  ${t.tape.id} ${t.tape.name}  轮数=${t.tape.rounds} 种子=${t.tape.seed}  ` +
      `参考=${r.referenceCount} 回放=${r.replayCount} 匹配=${r.matchedCount}  ` +
      `增报=${r.extraCount} 漏报=${r.missingCount} 溯源=${r.allTraceable ? 'OK' : 'FAIL'}  ` +
      `复核=${r.exactMatch ? 'EXACT' : 'MISMATCH'}  (${t.replay.elapsedMs} ms)`,
  );
}
console.log(`\n总体结论      : ${report.passed ? 'PASS ✓ 七次命中全部可溯源，无增报无漏报' : 'FAIL ✗ 核对未通过'}`);
process.exit(report.passed ? 0 : 1);
