// Material inventory: 100,000 ordinary specimens mixed with a small registered set
// of fluorescent specimens. Placement is deterministic so every replay maps to the
// exact same original item on every machine and every run.

import { mulberry32, indexFromUint32, hashString, pad6, pad3 } from './rng.js';

export const DEFAULT_ORDINARY = 100000;
export const DEFAULT_FLUORESCENT = 12;
export const DEFAULT_PLACEMENT_SEED = 20261209;

const ZONES = ['甲库-A区', '甲库-B区', '乙库-恒温区', '乙库-避光区', '丙库-抽检区', '丁库-待检区'];
const ORDINARY_NAMES = ['普通硅酸盐料', '普通陶瓷坯料', '普通玻璃熔料', '普通矿物粉料', '普通金属合金料'];
const FLUORESCENT_NAMES = ['荧光稀土料', '荧光磷光体料', '荧光标记粉料', '荧光示踪剂料'];

// Compact replay catalog: only what the hot loop needs.
// kind[idx] === 1 marks a fluorescent slot; itemId[idx] is the original material number.
export function buildCatalog({
  ordinaryCount = DEFAULT_ORDINARY,
  fluorescentCount = DEFAULT_FLUORESCENT,
  placementSeed = DEFAULT_PLACEMENT_SEED,
} = {}) {
  if (!Number.isInteger(ordinaryCount) || ordinaryCount <= 0) {
    throw new Error('ordinaryCount must be a positive integer');
  }
  if (!Number.isInteger(fluorescentCount) || fluorescentCount < 0) {
    throw new Error('fluorescentCount must be a non-negative integer');
  }
  const n = ordinaryCount + fluorescentCount;
  const kind = new Uint8Array(n);
  const itemId = new Array(n);

  const rng = mulberry32(placementSeed >>> 0);
  const slots = new Set();
  let guard = 0;
  while (slots.size < fluorescentCount && guard < fluorescentCount * 64 + 1024) {
    slots.add(indexFromUint32(rng(), n));
    guard++;
  }
  if (slots.size !== fluorescentCount) {
    // Extremely unlikely; fall back to a deterministic strided placement.
    for (let k = 0; slots.size < fluorescentCount && k < n; k++) {
      slots.add(Math.floor((k + 0.5) * n / fluorescentCount));
    }
  }

  const fluorescentSlots = [...slots].sort((a, b) => a - b);
  const fluorescent = fluorescentSlots.map((slot, k) => {
    const id = `YG-${pad3(k + 1)}`;
    kind[slot] = 1;
    itemId[slot] = id;
    return { id, slot, ordinal: k + 1 };
  });

  let ordinaryOrdinal = 0;
  for (let slot = 0; slot < n; slot++) {
    if (kind[slot] === 1) continue;
    ordinaryOrdinal++;
    itemId[slot] = `PT-${pad6(ordinaryOrdinal)}`;
  }

  return {
    ordinaryCount,
    fluorescentCount,
    total: n,
    placementSeed: placementSeed >>> 0,
    kind,
    itemId,
    fluorescent,
  };
}

function dateFromHash(h) {
  // Stable入库日期 between 2025-01-01 and 2026-11-30.
  const start = Date.UTC(2025, 0, 1);
  const span = Date.UTC(2026, 10, 30) - start;
  const d = new Date(start + (h % span));
  return d.toISOString().slice(0, 10);
}

// Full original-record DTO for one material. Generated deterministically from its id.
export function buildMaterialRecord(catalog, index) {
  const id = catalog.itemId[index];
  const isFluorescent = catalog.kind[index] === 1;
  const h = hashString(id);

  if (isFluorescent) {
    const ordinal = catalog.fluorescent.find((f) => f.id === id)?.ordinal ?? (h % catalog.fluorescentCount) + 1;
    const name = FLUORESCENT_NAMES[h % FLUORESCENT_NAMES.length];
    return {
      id,
      kind: 'fluorescent',
      kindLabel: '荧光料',
      name: `${name} ${pad3(ordinal)}`,
      batch: `YG-B26-${pad3(ordinal)}${pad3(h % 1000)}`,
      zone: ZONES[2 + (h % 2)], // 恒温/避光区
      spec: `粒径 ${40 + (h % 60)} μm · 纯度 ${99 + (h % 9) / 10}.${h % 10}%`,
      receivedAt: dateFromHash(h),
      eligible: true,
      qualification: '荧光稀有材质资格',
      qualificationCode: `YG-CERT-2026-${pad3(ordinal)}`,
      qualificationReason: '登记档案载明 365nm 激发下存在特征荧光发射，列入稀有材质抽查名录，资格为固有登记属性，与回放命中次数无关。',
      fluorescence: {
        excitationNm: 365,
        emissionNm: 510 + (h % 40),
        intensity: 82 + (h % 18) + (h % 10) / 10,
      },
      slot: index,
    };
  }

  const ordinal = Number(id.slice(3));
  return {
    id,
    kind: 'ordinary',
    kindLabel: '普通料',
    name: `${ORDINARY_NAMES[h % ORDINARY_NAMES.length]} ${pad6(ordinal)}`,
    batch: `PT-B25-${String(1000 + (h % 9000))}`,
    zone: ZONES[h % ZONES.length],
    spec: `粒度 ${20 + (h % 120)} 目 · 含水率 ${(h % 8) / 10}.${h % 9}%`,
    receivedAt: dateFromHash(h),
    eligible: false,
    qualification: '普通料（不具备荧光稀有资格）',
    qualificationCode: null,
    qualificationReason: '常规物料台账登记，无荧光特征记录，不属于稀有荧光抽查范围。',
    fluorescence: null,
    slot: index,
  };
}

// Build all 100k+ rich records once for the registry/API.
export function buildInventory(catalog = buildCatalog()) {
  const items = new Array(catalog.total);
  const byId = new Map();
  for (let i = 0; i < catalog.total; i++) {
    const rec = buildMaterialRecord(catalog, i);
    items[i] = rec;
    byId.set(rec.id, rec);
  }
  return { catalog, items, byId };
}
