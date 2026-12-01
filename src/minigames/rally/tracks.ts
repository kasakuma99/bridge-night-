import { LAPS, buildTrack, wrap, type Track, type TrackDef, type TrackId } from "./logic";

/**
 * The tracks. Points are metres, in driving order; the start line is at the first point, so put it on a straight.
 * tests/rally.test.ts checks that no two parts of a track come close enough for their barriers to touch,
 * and that the test driver gets round. Boost pads go on straights or gentle bends, not right before a hairpin. Board ids: see boardOf() (MUST MATCH the migrations).
 */
export const TRACK_DEFS: (TrackDef & { id: TrackId })[] = [
  {
    id: "meadow",
    name: "Meadow Loop",
    blurb: "Fast and flowing. Long straights, sweeping bends.",
    points: [
      [0, 0],
      [140, 0],
      [215, 25],
      [245, 95],
      [215, 165],
      [140, 185],
      [95, 140],
      [40, 150],
      [-10, 215],
      [-95, 215],
      [-150, 150],
      [-140, 70],
      [-75, 15],
    ],
    pads: [
      [60, 0],
      [615, -3.5],
      [985, 3.5],
    ],
    theme: { sky: 0x9fd3ff, fog: 0xcfe8ff, ground: 0x5c9e3f, road: 0x3b3f46, props: "trees" },
  },
  {
    id: "canyon",
    name: "Canyon Run",
    blurb: "Tight and technical. Hairpins: lift off, or hold Space and drift.",
    points: [
      [0, 0],
      [150, 0],
      [225, -35],
      [245, -115],
      [200, -175],
      [135, -160],
      [110, -100],
      [55, -80],
      [10, -135],
      [-60, -165],
      [-125, -120],
      [-140, -40],
      [-95, 15],
      [-45, 10],
    ],
    pads: [
      [60, 0],
      [630, -3.5],
      [1030, 3.5],
    ],
    theme: { sky: 0xf6c28b, fog: 0xf3d2a8, ground: 0xc9874a, road: 0x4a4038, props: "rocks" },
  },
];

const cache = new Map<TrackId, Track>();

export function getTrack(id: TrackId): Track {
  let t = cache.get(id);
  if (!t) {
    t = buildTrack(TRACK_DEFS.find((d) => d.id === id) ?? TRACK_DEFS[0]);
    cache.set(id, t);
  }
  return t;
}

export const isTrackId = (v: unknown): v is TrackId => TRACK_DEFS.some((d) => d.id === v);
/** Leaderboard of a track and lap count. Three laps keeps the first board ids ("rally-<id>"), the others are "rally-<id>-<laps>". */
export const boardOf = (id: TrackId, laps = LAPS) => (laps === LAPS ? `rally-${id}` : `rally-${id}-${laps}`);

/** The track as an SVG path for the mini map: points every few metres, scaled into a box of `size`. */
export function trackPath(t: Track, size: number, pad = 6): { d: string; map: (x: number, z: number) => [number, number] } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < t.n; i++) {
    minX = Math.min(minX, t.xs[i]);
    maxX = Math.max(maxX, t.xs[i]);
    minZ = Math.min(minZ, t.zs[i]);
    maxZ = Math.max(maxZ, t.zs[i]);
  }
  const sc = (size - pad * 2) / Math.max(maxX - minX, maxZ - minZ);
  const ox = pad + (size - pad * 2 - (maxX - minX) * sc) / 2;
  const oz = pad + (size - pad * 2 - (maxZ - minZ) * sc) / 2;
  // seen from above with the camera's left/right: mirror x so a left turn on screen is a left turn on the map
  const map = (x: number, z: number): [number, number] => [size - (ox + (x - minX) * sc), size - (oz + (z - minZ) * sc)];
  let d = "";
  for (let i = 0; i < t.n; i += 4) {
    const [px, py] = map(t.xs[wrap(i, t.n)], t.zs[wrap(i, t.n)]);
    d += (i ? "L" : "M") + px.toFixed(1) + " " + py.toFixed(1);
  }
  if (!t.closed) {
    // an open track: run on to its very end, and don't join it up
    const [px, py] = map(t.xs[t.n - 1], t.zs[t.n - 1]);
    return { d: d + "L" + px.toFixed(1) + " " + py.toFixed(1), map };
  }
  return { d: d + "Z", map };
}
