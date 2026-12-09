// Deterministic seeded PRNG primitives shared by the CLI, server, workers and browser.
// All replay results are reproducible from (tape seed, round count, catalog placement seed).

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

// Returns a uniform float in [0, 1) from a mulberry32 stream.
export function uniformFromUint32(u) {
  return (u >>> 0) / 4294967296;
}

// Maps a raw 32-bit random word to a slot index in [0, n).
// The same mapping must be used by calibration, tape replay and bulk shards.
export function indexFromUint32(u, n) {
  return Math.floor(((u >>> 0) / 4294967296) * n);
}

// Deterministic 32-bit hash of a string, used for stable per-item attributes.
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function pad6(n) {
  return String(n).padStart(6, '0');
}

export function pad3(n) {
  return String(n).padStart(3, '0');
}
