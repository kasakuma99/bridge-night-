/* Speedington City: tracks built for you (Hot Seat). Pure functions, tested in tests/rally.test.ts.
   A track is laid on a grid of CELL-metre squares, so the corners are the tight 90° bends and hairpins that the
   drift is made for:
   every track is a sprint: a random walk over the grid that never crosses itself, from a start to a finish.
   The same code (seed + size + scenery) always gives the same track. */
import { SAMPLE_STEP, WALL, at, buildTrack, turnAhead, type Theme, type Track, type TrackDef } from "./logic";

/** One grid square, metres. Parallel parts of the road are at least this far apart. */
export const CELL = 50;

export type GenSize = "s" | "m" | "l";
export type GenScenery = "canyon" | "meadow" | "city";

export interface GenOpts {
  seed: number;
  size: GenSize;
  scenery: GenScenery;
}

export const SIZES: { id: GenSize; name: string; cells: number }[] = [
  { id: "s", name: "Short", cells: 10 },
  { id: "m", name: "Medium", cells: 16 },
  { id: "l", name: "Long", cells: 24 },
];

export const SCENERY: Record<GenScenery, { name: string; theme: Theme }> = {
  canyon: { name: "Canyon", theme: { sky: 0xf6c28b, fog: 0xf3d2a8, ground: 0xc9874a, road: 0x4a4038, props: "rocks" } },
  meadow: { name: "Meadow", theme: { sky: 0x9fd3ff, fog: 0xcfe8ff, ground: 0x5c9e3f, road: 0x3b3f46, props: "trees" } },
  city: { name: "City", theme: { sky: 0xa9c4dd, fog: 0xc7d6e4, ground: 0x7d8188, road: 0x2e3238, props: "city" } },
};

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Pt = [number, number];
const key = (x: number, y: number) => x * 1000 + y;
const DIRS: Pt[] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

/** A walk over grid squares that never visits one twice: `cells` squares, mostly straight on, sometimes a turn. */
function walk(r: () => number, cells: number): Pt[] | null {
  for (let attempt = 0; attempt < 60; attempt++) {
    const path: Pt[] = [[0, 0]];
    const seen = new Set([key(0, 0)]);
    /** The turn made at each square: 0 straight, 1 left, -1 right. */
    const turns: number[] = [];
    let d = 0;
    while (path.length < cells) {
      const [x, y] = path[path.length - 1];
      // the first two squares and the last one are straight: room for the grid and a clean finish
      const straightOnly = path.length < 3 || path.length === cells - 1;
      const t1 = turns[turns.length - 1] ?? 0;
      const t2 = turns[turns.length - 2] ?? 0;
      const opts: { turn: number; w: number }[] = [];
      for (const turn of straightOnly ? [0] : [0, 1, -1]) {
        const nd = (d + turn + 4) % 4;
        if (seen.has(key(x + DIRS[nd][0], y + DIRS[nd][1]))) continue;
        // two turns the same way in a row make a hairpin (good, now and then); three would spiral into itself
        const w = turn === 0 ? 1.1 : turn === t1 && turn === t2 ? 0 : turn === t1 ? 0.5 : 1;
        if (w > 0) opts.push({ turn, w });
      }
      if (!opts.length) break;
      let pick = r() * opts.reduce((a, o) => a + o.w, 0);
      let o = opts[opts.length - 1];
      for (const c of opts) {
        pick -= c.w;
        if (pick <= 0) {
          o = c;
          break;
        }
      }
      turns.push(o.turn);
      d = (d + o.turn + 4) % 4;
      const nx = x + DIRS[d][0];
      const ny = y + DIRS[d][1];
      path.push([nx, ny]);
      seen.add(key(nx, ny));
    }
    if (path.length === cells) return path;
  }
  return null;
}

/** Parts of the road further apart along it than this must be well clear of each other (their barriers can't meet). */
const NEAR_ARC = 90;
const CLEAR = 2 * WALL + 4;

/** No two parts of the track come close enough for their barriers to touch (the same rule the fixed tracks pass). */
export function trackClear(t: Track): boolean {
  for (let i = 0; i < t.n; i += 2)
    for (let j = i + 2; j < t.n; j += 2) {
      const d = Math.abs(t.s[i] - t.s[j]);
      const arc = t.closed ? Math.min(d, t.length - d) : d;
      if (arc < NEAR_ARC) continue;
      if (Math.hypot(t.xs[i] - t.xs[j], t.zs[i] - t.zs[j]) <= CLEAR) return false;
    }
  return true;
}

/** Boost pads on the long straights: one every so often, never right before a corner. */
function padsFor(t: Track, r: () => number): [number, number][] {
  const out: [number, number][] = [];
  let lastAt = -Infinity;
  const end = t.closed ? t.length - 80 : t.length - 30;
  for (let m = 40; m < end; m += 5) {
    const i = at(t, t.start + Math.round(m / SAMPLE_STEP));
    if (m - lastAt < 260) continue;
    if (turnAhead(t, i, 70) < 0.08 && turnAhead(t, Math.max(0, i - 10), 15) < 0.05) {
      out.push([m, [-3.5, 0, 3.5][Math.floor(r() * 3)]]);
      lastAt = m;
    }
  }
  return out;
}

/** A short code for a track: the seed in base 36, upper case (what players see and can tell each other). */
export const codeOf = (seed: number) => (seed >>> 0).toString(36).toUpperCase().padStart(4, "0");
export const newSeed = () => Math.floor(Math.random() * 36 ** 5);

/** Build the track for these options. Always gives a track (tries the next seeds if one doesn't fit). */
export function generate(o: GenOpts): Track {
  const cells = SIZES.find((s) => s.id === o.size)?.cells ?? SIZES[1].cells;
  const sc = SCENERY[o.scenery] ?? SCENERY.canyon;
  const name = `${sc.name} ${codeOf(o.seed)}`;
  const def: TrackDef = { id: `gen-${o.size}-${o.scenery}-${codeOf(o.seed)}`, name, blurb: "", points: [], open: true, seed: o.seed, theme: sc.theme };
  for (let tries = 0; tries < 40; tries++) {
    const r = rng(o.seed * 7919 + tries * 104729 + 2 + cells * 31);
    const path = walk(r, cells + 2);
    if (!path) continue;
    const pts = path.map(([x, y]) => [x * CELL, y * CELL] as Pt);
    // the road runs on 40 m behind the start square and past the finish square, then a barrier
    const [a, b] = [pts[0], pts[1]];
    const [y, z] = [pts[pts.length - 2], pts[pts.length - 1]];
    const back: Pt = [a[0] - ((b[0] - a[0]) / CELL) * 40, a[1] - ((b[1] - a[1]) / CELL) * 40];
    const on: Pt = [z[0] + ((z[0] - y[0]) / CELL) * 40, z[1] + ((z[1] - y[1]) / CELL) * 40];
    def.points = [back, ...pts, on];
    def.pads = undefined;
    const t = buildTrack(def);
    if (!trackClear(t)) continue;
    def.pads = padsFor(t, r);
    return buildTrack(def);
  }
  // nothing fitted (very unlikely): a straight with one bend
  def.id = `gen-plain-${codeOf(o.seed)}`;
  def.points = [
    [0, -40],
    [0, 0],
    [0, 200],
    [0, 400],
    [200, 400],
    [400, 400],
    [440, 400],
  ];
  return buildTrack(def);
}
