// Full reconciliation of the four shipped tapes against their reference records.
// This is the acceptance core: exactly seven fluorescent hits, every one traceable
// to a real original fluorescent item, zero extra and zero missing reports.

import { buildInventory } from './inventory.js';
import { replayTape, reconcileTape, sumCounts, mergeTapeHits } from './replay.js';
import { TAPE_REFERENCE, TAPES } from './tape-store.js';

export function verifyAll() {
  const inventory = buildInventory();
  const { catalog } = inventory;

  const tapeReports = [];
  const replays = [];

  for (const tape of TAPES) {
    const replay = replayTape(tape, catalog);
    const reconciliation = reconcileTape(tape, replay, catalog);
    replays.push(replay);
    tapeReports.push({
      tape: {
        id: tape.id,
        name: tape.name,
        description: tape.description,
        rounds: tape.rounds,
        seed: tape.seed,
      },
      replay: {
        elapsedMs: replay.elapsedMs,
        hitCount: replay.hits.length,
      },
      reconciliation,
      referenceHits: tape.referenceHits,
      replayHits: replay.hits.map((h) => ({ ...h })),
    });
  }

  const allCounts = sumCounts(replays.map((r) => r.counts));
  const ledger = mergeTapeHits(replays);

  const referenceTotal = TAPES.reduce((n, t) => n + t.referenceHits.length, 0);
  const replayTotal = ledger.length;

  const allTraceable = tapeReports.every((r) => r.reconciliation.allTraceable);
  const exactMatch = tapeReports.every((r) => r.reconciliation.exactMatch);
  const totalExtra = tapeReports.reduce((n, r) => n + r.reconciliation.extraCount, 0);
  const totalMissing = tapeReports.reduce((n, r) => n + r.reconciliation.missingCount, 0);

  const fluorescentRecords = inventory.items.filter((it) => it.kind === 'fluorescent');
  const eligibleFluorescent = fluorescentRecords.filter((it) => it.eligible);
  const shortTape = TAPES.find((t) => t.id === TAPE_REFERENCE.invariants.shortTapeId);
  const shortReport = tapeReports.find((r) => r.tape.id === shortTape.id);

  // Every one of the seven reference events must resolve to a distinct-or-not original.
  const originTrace = TAPES.flatMap((tape) =>
    tape.referenceHits.map((ref) => {
      const record = inventory.byId.get(ref.itemId) ?? null;
      return {
        tapeId: tape.id,
        round: ref.round,
        itemId: ref.itemId,
        found: record !== null,
        kind: record?.kind ?? null,
        eligible: record?.eligible ?? false,
        record: record ? publicRecord(record) : null,
      };
    }),
  );

  const passed =
    referenceTotal === 7 &&
    replayTotal === 7 &&
    originTrace.length === 7 &&
    originTrace.every((o) => o.found && o.kind === 'fluorescent' && o.eligible) &&
    allTraceable &&
    exactMatch &&
    totalExtra === 0 &&
    totalMissing === 0 &&
    shortReport.replay.hitCount === 0 &&
    eligibleFluorescent.length === catalog.fluorescentCount &&
    catalog.fluorescentCount === 12;

  return {
    passed,
    generatedAt: new Date().toISOString(),
    summary: {
      tapeCount: TAPES.length,
      inventoryTotal: catalog.total,
      ordinaryCount: catalog.ordinaryCount,
      fluorescentCount: catalog.fluorescentCount,
      referenceFluorescentHits: referenceTotal,
      replayFluorescentHits: replayTotal,
      traceableOriginals: originTrace.filter((o) => o.found).length,
      extraReports: totalExtra,
      missingReports: totalMissing,
      distinctReferenceItems: new Set(TAPES.flatMap((t) => t.referenceHits.map((h) => h.itemId))).size,
      shortTapeId: shortTape.id,
      shortTapeRounds: shortTape.rounds,
      shortTapeHits: shortReport.replay.hitCount,
      eligibleFluorescentCount: eligibleFluorescent.length,
    },
    originTrace,
    tapeReports,
    ledger,
    allCounts,
  };
}

export function publicRecord(rec) {
  const { slot, ...rest } = rec;
  return { ...rest, slot };
}
