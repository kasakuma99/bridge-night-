/* Speedington City: the rules. Pure functions only (tested in tests/rally.test.ts): the track, the car, laps, ghosts, Versus.
   World units are metres, seen from above as (x, z); heading h = 0 drives towards +z, the car's forward is (sin h, cos h).
   The 3D view is ./scene.ts, the screens are ./Game.tsx and ./Versus.tsx. */
import type { RoomPlayer } from "../room/types";

/* ---------- tracks ---------- */

export type TrackId = "meadow" | "canyon";

export interface Theme {
  sky: number;
  fog: number;
  ground: number;
  road: number;
  /** "trees" for the meadow, "rocks" for the canyon, "city" for blocks of buildings. */
  props: "trees" | "rocks" | "city";
}

export interface TrackDef {
  /** A fixed track's TrackId, or "gen-<code>" for a generated one (./gen.ts). */
  id: string;
  name: string;
  blurb: string;
  /** Control points in driving order. A loop starts at the first one; an open track (sprint) starts at the second
   *  and finishes at the second to last (the first and last are the road behind the start and after the finish). */
  points: [number, number][];
  /** A sprint from a start to a finish instead of a closed loop. */
  open?: boolean;
  /** Seed for the scenery. */
  seed?: number;
  /** Boost pads: [metres after the start line, metres from the centre line (+ = left)]. */
  pads?: [number, number][];
  theme: Theme;
}

export interface Track {
  def: TrackDef;
  /** Centre line, one sample every SAMPLE_STEP metres. */
  xs: Float64Array;
  zs: Float64Array;
  /** Unit tangent (driving direction) at each sample. */
  tx: Float64Array;
  tz: Float64Array;
  /** Distance along the line at each sample. */
  s: Float64Array;
  n: number;
  /** A loop (the last sample joins the first). Open tracks end in a barrier at both ends. */
  closed: boolean;
  /** Samples of the start and finish lines (a loop: both 0). */
  start: number;
  finish: number;
  /** One lap, or start to finish on an open track, metres. */
  length: number;
  /** Boost pads (from def.pads). */
  pads: Pad[];
}

/** A boost pad: at centre sample i, `lat` metres from the centre line (+ = left). */
export interface Pad {
  i: number;
  lat: number;
}

/** Half the width of the tarmac. */
export const ROAD_HALF = 7;
/** Past this the car is on the grass (slow). */
export const GRASS_FROM = ROAD_HALF + 0.6;
/** The barrier, from the centre line. */
export const WALL = 14;
export const SAMPLE_STEP = 1;
export const LAPS = 3;
/** The lap counts you can race. Each has its own leaderboard per track. */
export const LAP_CHOICES = [1, 3, 5];

/** Boost pads: half their length and width (metres), and what driving over one does. */
export const PAD = { halfLen: 3, halfWidth: 2.2 };
export const BOOST = {
  /** Seconds of boost from one pad. */
  time: 1.5,
  /** Top speed while boosting, times the normal top speed. */
  top: 1.3,
  /** Extra push forward, m/s². */
  push: 24,
};

/* ---------- centripetal Catmull-Rom through the points ---------- */

function catmull(points: readonly [number, number][], perSeg: number, open = false): [number, number][] {
  const n = points.length;
  const out: [number, number][] = [];
  // open: the line runs from the first point to the last, the ends mirrored so it leaves them straight
  const P = (i: number): [number, number] => {
    if (!open) return points[((i % n) + n) % n];
    if (i < 0) return [2 * points[0][0] - points[1][0], 2 * points[0][1] - points[1][1]];
    if (i >= n) return [2 * points[n - 1][0] - points[n - 2][0], 2 * points[n - 1][1] - points[n - 2][1]];
    return points[i];
  };
  const knot = (t: number, a: [number, number], b: [number, number]) => t + Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1]));
  for (let i = 0; i < (open ? n - 1 : n); i++) {
    const p0 = P(i - 1);
    const p1 = P(i);
    const p2 = P(i + 1);
    const p3 = P(i + 2);
    const t0 = 0;
    const t1 = knot(t0, p0, p1);
    const t2 = knot(t1, p1, p2);
    const t3 = knot(t2, p2, p3);
    for (let k = 0; k < perSeg; k++) {
      const t = t1 + ((t2 - t1) * k) / perSeg;
      const pt: [number, number] = [0, 0];
      for (let d = 0; d < 2; d++) {
        const a1 = ((t1 - t) / (t1 - t0)) * p0[d] + ((t - t0) / (t1 - t0)) * p1[d];
        const a2 = ((t2 - t) / (t2 - t1)) * p1[d] + ((t - t1) / (t2 - t1)) * p2[d];
        const a3 = ((t3 - t) / (t3 - t2)) * p2[d] + ((t - t2) / (t3 - t2)) * p3[d];
        const b1 = ((t2 - t) / (t2 - t0)) * a1 + ((t - t0) / (t2 - t0)) * a2;
        const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3;
        pt[d] = ((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2;
      }
      out.push(pt);
    }
  }
  if (open) out.push([points[n - 1][0], points[n - 1][1]]);
  return out;
}

/** The centre line, resampled every SAMPLE_STEP metres. */
export function buildTrack(def: TrackDef): Track {
  const open = !!def.open;
  const dense = catmull(def.points, 80, open);
  // cumulative length of the dense line (a loop joins the last point to the first)
  const cum = [0];
  const segs = open ? dense.length - 1 : dense.length;
  for (let i = 1; i <= segs; i++) {
    const a = dense[i - 1];
    const b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[segs];
  // open: a sample at both ends
  const n = Math.max(16, Math.round(total / SAMPLE_STEP) + (open ? 1 : 0));
  const xs = new Float64Array(n);
  const zs = new Float64Array(n);
  const s = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const want = (i * total) / (open ? n - 1 : n);
    while (j < segs - 1 && cum[j + 1] < want) j++;
    const f = (want - cum[j]) / (cum[j + 1] - cum[j] || 1);
    const a = dense[j];
    const b = dense[(j + 1) % dense.length];
    xs[i] = a[0] + (b[0] - a[0]) * f;
    zs[i] = a[1] + (b[1] - a[1]) * f;
    s[i] = want;
  }
  const tx = new Float64Array(n);
  const tz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = open ? Math.max(0, i - 1) : (i - 1 + n) % n;
    const b = open ? Math.min(n - 1, i + 1) : (i + 1) % n;
    const dx = xs[b] - xs[a];
    const dz = zs[b] - zs[a];
    const l = Math.hypot(dx, dz) || 1;
    tx[i] = dx / l;
    tz[i] = dz / l;
  }
  const t: Track = { def, xs, zs, tx, tz, s, n, closed: !open, start: 0, finish: 0, length: total, pads: [] };
  if (open) {
    const p = def.points;
    t.start = nearest(t, p[1][0], p[1][1]);
    t.finish = nearest(t, p[p.length - 2][0], p[p.length - 2][1]);
    t.length = s[t.finish] - s[t.start];
  }
  t.pads = placePads(t);
  return t;
}

/** The boost pads of a track, from its def (metres after the start line -> nearest sample). */
export function placePads(t: Track): Pad[] {
  return (t.def.pads ?? []).map(([m, lat]) => ({ i: at(t, t.start + Math.round(m / SAMPLE_STEP)), lat }));
}

/** Wrap a sample index into 0..n-1. */
export const wrap = (i: number, n: number) => ((i % n) + n) % n;
/** A sample index on the track: wrapped round a loop, held at the ends of an open track. */
export const at = (t: Track, i: number) => (t.closed ? wrap(i, t.n) : Math.max(0, Math.min(t.n - 1, i)));

/** The nearest centre sample, looking `window` samples around `hint` (or everywhere when hint < 0). */
export function nearest(t: Track, x: number, z: number, hint = -1, window = 40): number {
  let best = 0;
  let bd = Infinity;
  const from = hint < 0 ? 0 : hint - window;
  const to = hint < 0 ? t.n - 1 : hint + window;
  for (let k = from; k <= to; k++) {
    const i = at(t, k);
    const dx = x - t.xs[i];
    const dz = z - t.zs[i];
    const d = dx * dx + dz * dz;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** Signed distance from the centre line at sample i (+ = to the left of the driving direction). */
export function lateral(t: Track, i: number, x: number, z: number): number {
  return (x - t.xs[i]) * t.tz[i] - (z - t.zs[i]) * t.tx[i];
}

/** Heading that drives along the tangent at sample i. */
export const headingAt = (t: Track, i: number) => Math.atan2(t.tx[i], t.tz[i]);

/** Curvature-ish: how much the line turns over the next `ahead` metres (radians). */
export function turnAhead(t: Track, i: number, ahead: number): number {
  const j = at(t, i + Math.round(ahead / SAMPLE_STEP));
  const a = Math.atan2(t.tx[i], t.tz[i]);
  const b = Math.atan2(t.tx[j], t.tz[j]);
  return Math.abs(angleDiff(b, a));
}

export const angleDiff = (a: number, b: number) => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

/* ---------- the car ---------- */

export interface Input {
  gas: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  /** Drift button: steer hard at speed and press it (or tap the brake) to throw the car into a drift. */
  drift: boolean;
}
export const NO_INPUT: Input = { gas: false, brake: false, left: false, right: false, drift: false };

export interface Car {
  x: number;
  z: number;
  h: number;
  vx: number;
  vz: number;
  /** Smoothed steering, -1 (right) .. 1 (left). */
  steer: number;
  /** Nearest centre sample. */
  idx: number;
  /** Distance driven along the track since the start line (negative on the grid). */
  dist: number;
  /** Laps done. */
  lap: number;
  /** Race time in seconds since the green light. */
  t: number;
  /** Race time when the current lap started. */
  lapStart: number;
  /** Lap times, ms. */
  laps: number[];
  /** Total race time in ms once finished. */
  finished: number | null;
  offroad: boolean;
  /** Seconds spent driving the wrong way (shown after a moment). */
  wrongT: number;
  /** Seconds of boost left (from a pad). */
  boost: number;
  /** Sliding sideways in a drift; driftDir is the way it turns (1 = left, -1 = right). */
  drift: boolean;
  driftDir: number;
  /** Seconds into the current drift. */
  driftT: number;
}

/**
 * The car. Handles like a canyon racer: lots of grip, but at speed it can't turn tightly, so it runs wide in a
 * hairpin. Steer hard and tap the brake (or press drift) and it swings sideways into a drift that keeps almost all
 * of its speed and turns much tighter. Hold the steering to hold the drift; let go (or steer the other way) and it
 * straightens up and grips again.
 */
export const CAR = {
  /** Top speed on tarmac, m/s (about 160 km/h). */
  vmax: 44,
  /** Top speed on grass. */
  vgrass: 17,
  accel: 17,
  brake: 30,
  reverse: 9,
  /** Turn rate when gripping, at low and at top speed, rad/s. */
  turnLow: 2.3,
  turnHigh: 0.95,
  /** How fast sideways slip dies away when gripping (1/s): road, grass. */
  grip: 8,
  gripGrass: 4,
  /** A drift starts above this speed (m/s, about 60 km/h) and ends below 0.6 of it. */
  driftMin: 17,
  /** How fast the nose swings round in a drift at full lock (rad/s). */
  driftTurn: 1.75,
  /** How fast the car's path follows its nose in a drift (1/s): lower = longer, wider slides. */
  driftGrip: 3,
  /** The kick that starts a drift: the nose swings this far (rad) over the first moment. */
  driftKick: 0.22,
  /** The most the car slides sideways before it stops swinging further (rad, about 60°). */
  driftMaxSlip: 1.05,
  /** Speed lost in a drift: this share per second, times how sideways the car is (sin of the slip angle). */
  driftDrag: 0.22,
  /** Speed above the top speed (from a boost) bleeds away this slowly on tarmac (1/s), so a boost lasts down a straight. */
  overBleed: 0.12,
  /** On the grass it goes fast. */
  overBleedGrass: 2.2,
  /** Steering scrubs speed: at full lock and top speed you lose this share of your speed per second. */
  turnDrag: 0.3,
};

/** A car on the grid: slot 0 is on pole, the others two by two behind it. */
export function newCar(t: Track, slot = 0): Car {
  const back = 6 + Math.floor(slot / 2) * 7;
  const i = at(t, t.start - Math.round(back / SAMPLE_STEP));
  const side = slot % 2 === 0 ? 3 : -3;
  // left of the driving direction is (tz, -tx), the same axis lateral() uses
  const x = t.xs[i] + t.tz[i] * side;
  const z = t.zs[i] - t.tx[i] * side;
  return { x, z, h: headingAt(t, i), vx: 0, vz: 0, steer: 0, idx: i, dist: -back, lap: 0, t: 0, lapStart: 0, laps: [], finished: null, offroad: false, wrongT: 0, boost: 0, drift: false, driftDir: 0, driftT: 0 };
}

export const speedOf = (c: Car) => Math.hypot(c.vx, c.vz);

export type CarEvent = "lap" | "finish" | "wall" | "boost";

const PHYS_DT = 1 / 120;

/** Move the car on by dt seconds (split into small physics steps). Returns what happened. */
export function stepCar(t: Track, c: Car, input: Input, dt: number, laps = LAPS): CarEvent[] {
  const ev: CarEvent[] = [];
  if (c.finished !== null) input = { ...NO_INPUT, brake: true };
  let left = Math.min(dt, 0.1);
  while (left > 1e-9) {
    const h = Math.min(PHYS_DT, left);
    left -= h;
    physics(t, c, input, h, ev);
    progress(t, c, laps, ev);
    if (c.finished === null) c.t += h;
  }
  return ev;
}

function physics(t: Track, c: Car, inp: Input, dt: number, ev: CarEvent[]) {
  const fx = Math.sin(c.h);
  const fz = Math.cos(c.h);
  // right is (-fz, fx); the slip axis below uses left = (fz, -fx)
  let vf = c.vx * fx + c.vz * fz;
  let vl = c.vx * fz - c.vz * fx;
  const lat = Math.abs(lateral(t, c.idx, c.x, c.z));
  c.offroad = lat > GRASS_FROM;
  let vtop = c.offroad ? CAR.vgrass : CAR.vmax;
  if (c.boost > 0) {
    c.boost = Math.max(0, c.boost - dt);
    vtop *= BOOST.top;
    if (vf >= 0 && vf < vtop) vf += BOOST.push * dt;
  }

  if (inp.gas && !inp.brake) {
    if (vf < vtop) vf += CAR.accel * (1 - Math.max(0, vf) / (vtop + 6)) * dt * (vf < 0 ? 2 : 1);
  } else if (inp.brake && !inp.gas) {
    if (vf > 0.5) vf -= CAR.brake * dt;
    else if (vf > -CAR.reverse) vf -= CAR.accel * 0.6 * dt;
  }
  // rolling drag; speed above the top speed (a boost you carried) fades slowly on tarmac, fast on the grass
  vf -= vf * (inp.gas ? 0.05 : 0.35) * dt;
  if (vf > vtop) vf -= (vf - vtop) * (c.offroad ? CAR.overBleedGrass : CAR.overBleed) * dt;

  const target = (inp.left ? 1 : 0) - (inp.right ? 1 : 0);
  c.steer += (target - c.steer) * Math.min(1, dt * 10);

  // into a drift: steering hard at speed and a dab of brake (or the drift button)
  if (!c.drift && (inp.drift || inp.brake) && Math.abs(c.steer) > 0.5 && Math.abs(target) > 0 && vf > CAR.driftMin && !c.offroad) {
    c.drift = true;
    c.driftDir = Math.sign(target);
    c.driftT = 0;
  }

  if (c.drift) {
    // the path (velocity) and the nose (heading) part ways; the path follows the nose, slowly
    c.driftT += dt;
    let sp = Math.hypot(c.vx, c.vz);
    let path = Math.atan2(c.vx, c.vz);
    const kick = c.driftT < 0.18 ? (CAR.driftKick / 0.18) * c.driftDir : 0;
    c.h += (c.steer * CAR.driftTurn + kick) * dt;
    let slip = angleDiff(c.h, path);
    if (Math.abs(slip) > CAR.driftMaxSlip) {
      c.h = path + Math.sign(slip) * CAR.driftMaxSlip;
      slip = Math.sign(slip) * CAR.driftMaxSlip;
    }
    const grip = c.offroad ? CAR.driftGrip * 0.6 : CAR.driftGrip;
    path += slip * (1 - Math.exp(-grip * dt));
    // speed: a little lost to the slide, gas pushes along the nose, brake still brakes
    sp -= sp * CAR.driftDrag * Math.abs(Math.sin(slip)) * dt;
    if (inp.gas && !inp.brake && sp < vtop) sp += CAR.accel * 0.8 * Math.cos(slip) * (1 - sp / (vtop + 6)) * dt;
    if (inp.brake && !inp.gas) sp = Math.max(0, sp - CAR.brake * 0.8 * dt);
    if (!inp.gas) sp -= sp * 0.3 * dt;
    if (sp > vtop) sp -= (sp - vtop) * (c.offroad ? CAR.overBleedGrass : CAR.overBleed) * dt;
    c.vx = Math.sin(path) * sp;
    c.vz = Math.cos(path) * sp;
    // out of it: straightened up, too slow, or steering the other way
    if (sp < CAR.driftMin * 0.6 || (c.driftT > 0.25 && Math.abs(slip) < 0.05) || (c.driftT > 0.1 && target === -c.driftDir && Math.abs(slip) < 0.3)) c.drift = false;
  } else {
    // turning costs speed, more the faster you go: straight lines keep it
    vf -= vf * CAR.turnDrag * Math.abs(c.steer) * Math.min(1, Math.abs(vf) / CAR.vmax) * dt;
    const sp = Math.abs(vf);
    const rate = CAR.turnLow + (CAR.turnHigh - CAR.turnLow) * Math.min(1, sp / CAR.vmax);
    const bite = Math.min(1, sp / 6);
    c.h += c.steer * rate * bite * Math.sign(vf || 1) * dt;

    vl *= Math.exp(-(c.offroad ? CAR.gripGrass : CAR.grip) * dt);

    const nfx = Math.sin(c.h);
    const nfz = Math.cos(c.h);
    c.vx = nfx * vf + nfz * vl;
    c.vz = nfz * vf - nfx * vl;
  }
  c.x += c.vx * dt;
  c.z += c.vz * dt;

  // the barrier
  const i = nearest(t, c.x, c.z, c.idx, 12);
  const l = lateral(t, i, c.x, c.z);
  if (Math.abs(l) > WALL) {
    const sign = Math.sign(l);
    const ax = t.tz[i] * sign;
    const az = -t.tx[i] * sign;
    const over = Math.abs(l) - WALL;
    c.x -= ax * over;
    c.z -= az * over;
    const vn = c.vx * ax + c.vz * az;
    if (vn > 0) {
      c.vx -= ax * vn * 1.4;
      c.vz -= az * vn * 1.4;
      if (vn > 5) {
        ev.push("wall");
        c.drift = false;
      }
    }
    c.vx *= 1 - 1.5 * dt;
    c.vz *= 1 - 1.5 * dt;
  }
  // an open track ends in a barrier across the road, behind the start and after the finish
  if (!t.closed && (i === 0 || i === t.n - 1)) {
    const sign = i === 0 ? -1 : 1;
    const ax = t.tx[i] * sign;
    const az = t.tz[i] * sign;
    const over = (c.x - t.xs[i]) * ax + (c.z - t.zs[i]) * az;
    if (over > 0) {
      c.x -= ax * over;
      c.z -= az * over;
      const vn = c.vx * ax + c.vz * az;
      if (vn > 0) {
        c.vx -= ax * vn * 1.4;
        c.vz -= az * vn * 1.4;
        if (vn > 5) ev.push("wall");
      }
      c.drift = false;
    }
  }
}

function progress(t: Track, c: Car, laps: number, ev: CarEvent[]) {
  const i = nearest(t, c.x, c.z, c.idx, 12);
  let ds = t.s[i] - t.s[c.idx];
  if (t.closed) {
    if (ds > t.length / 2) ds -= t.length;
    if (ds < -t.length / 2) ds += t.length;
  }
  c.dist += ds;
  c.idx = i;

  // boost pads
  if (c.boost < BOOST.time - 0.25) {
    const l = lateral(t, i, c.x, c.z);
    for (const p of t.pads) {
      let d = i - p.i;
      if (t.closed && d > t.n / 2) d -= t.n;
      if (t.closed && d < -t.n / 2) d += t.n;
      if (Math.abs(d * SAMPLE_STEP) <= PAD.halfLen && Math.abs(l - p.lat) <= PAD.halfWidth) {
        c.boost = BOOST.time;
        ev.push("boost");
        break;
      }
    }
  }

  const along = c.vx * t.tx[i] + c.vz * t.tz[i];
  c.wrongT = along < -3 ? c.wrongT + PHYS_DT : Math.max(0, c.wrongT - PHYS_DT * 3);

  if (c.finished !== null) return;
  const done = Math.floor(c.dist / t.length);
  if (done > c.lap) {
    c.lap = done;
    c.laps.push(Math.round((c.t - c.lapStart) * 1000));
    c.lapStart = c.t;
    if (c.lap >= laps) {
      c.finished = Math.round(c.t * 1000);
      ev.push("finish");
    } else ev.push("lap");
  }
}

/** Back on the road (R): on the centre line nearest to the car, facing the right way, stopped. */
export function respawn(t: Track, c: Car) {
  const i = c.idx;
  c.x = t.xs[i];
  c.z = t.zs[i];
  c.h = headingAt(t, i);
  c.vx = 0;
  c.vz = 0;
  c.steer = 0;
  c.wrongT = 0;
  c.boost = 0;
  c.drift = false;
}

/* ---------- cars bumping into each other (Versus) ---------- */

/** Each car is two circles along its length (it is about 2 m wide and 4.5 m long). */
export const CAR_R = 1.05;
const CAR_OFF = 1.15;

/** Another car as you see it: where it is, which way it points, how fast it moves. */
export interface Body {
  x: number;
  z: number;
  h: number;
  vx: number;
  vz: number;
}

/**
 * Push your car out of another one and share the bump. Only your own car moves (the other player does the same
 * for theirs on their screen), so each takes half of the impulse. Returns the closing speed (0 = no contact).
 */
export function collide(c: Car, o: Body): number {
  let best = 0;
  let nx = 0;
  let nz = 0;
  for (const a of [CAR_OFF, -CAR_OFF])
    for (const b of [CAR_OFF, -CAR_OFF]) {
      const dx = c.x + Math.sin(c.h) * a - (o.x + Math.sin(o.h) * b);
      const dz = c.z + Math.cos(c.h) * a - (o.z + Math.cos(o.h) * b);
      const d = Math.hypot(dx, dz);
      const over = 2 * CAR_R - d;
      if (over > best) {
        best = over;
        // dead centre on top of each other: push sideways
        nx = d > 1e-6 ? dx / d : Math.cos(c.h);
        nz = d > 1e-6 ? dz / d : -Math.sin(c.h);
      }
    }
  if (best <= 0) return 0;
  c.x += nx * best;
  c.z += nz * best;
  const vr = (c.vx - o.vx) * nx + (c.vz - o.vz) * nz;
  if (vr >= 0) return 0;
  const j = -vr * (1 + 0.3) * 0.5;
  c.vx += nx * j;
  c.vz += nz * j;
  return -vr;
}

/** A simple driver (tests, and the attract view): aims down the line and slows for corners. */
export function botInput(t: Track, c: Car, skill = 1): Input {
  const sp = speedOf(c);
  const look = at(t, c.idx + Math.round((8 + sp * 0.35) / SAMPLE_STEP));
  const want = Math.atan2(t.xs[look] - c.x, t.zs[look] - c.z);
  const d = angleDiff(want, c.h);
  const bend = turnAhead(t, c.idx, 25 + sp * 1.2);
  const safe = (CAR.vmax * skill) / (1 + bend * 1.6);
  return { gas: sp < safe, brake: sp > safe + 4, left: d > 0.04, right: d < -0.04, drift: false };
}

/* ---------- times ---------- */

/** 83456 -> "1:23.456". */
export function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "-:--.---";
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = Math.floor(ms % 1000);
  return `${m}:${String(s).padStart(2, "0")}.${String(r).padStart(3, "0")}`;
}

/** Slowest race time a board takes (10 minutes). MUST MATCH the migration. */
export const MAX_MS = 600_000;

/** A race faster than this can't be real: every lap at boosted top speed, all the way. */
export const minRaceMs = (t: Track, laps = LAPS) => Math.floor(((t.length * laps) / (CAR.vmax * BOOST.top)) * 1000 * 0.95);

/* ---------- ghosts: your best run, replayed ---------- */

/** One frame every GHOST_STEP seconds: [x, z, h], rounded. */
export const GHOST_STEP = 0.1;

export interface Ghost {
  /** The track's id (TrackDef.id). */
  track: string;
  ms: number;
  /** Flat [x, z, h, x, z, h, ...] */
  f: number[];
}

export function ghostPush(f: number[], c: Car) {
  f.push(Math.round(c.x * 10) / 10, Math.round(c.z * 10) / 10, Math.round(c.h * 100) / 100);
}

/** Where the ghost is at race time t (seconds), or null past its end. */
export function ghostAt(g: Ghost, t: number): { x: number; z: number; h: number } | null {
  const frames = g.f.length / 3;
  if (frames < 2 || t < 0) return frames ? { x: g.f[0], z: g.f[1], h: g.f[2] } : null;
  const k = t / GHOST_STEP;
  const i = Math.floor(k);
  if (i >= frames - 1) return null;
  const a = i * 3;
  const b = a + 3;
  const u = k - i;
  return { x: g.f[a] + (g.f[b] - g.f[a]) * u, z: g.f[a + 1] + (g.f[b + 1] - g.f[a + 1]) * u, h: g.f[a + 2] + angleDiff(g.f[b + 2], g.f[a + 2]) * u };
}

export function parseGhost(raw: string | null, track: string): Ghost | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Ghost;
    if (v && v.track === track && typeof v.ms === "number" && Array.isArray(v.f) && v.f.length % 3 === 0 && v.f.every((x) => typeof x === "number" && Number.isFinite(x))) return v;
  } catch {
    /* broken: no ghost */
  }
  return null;
}

/* ---------- Versus ---------- */

/** What a car shows to the others: [x, z, h, dist], rounded. */
export type CarPub = [number, number, number, number];

export const pubOf = (c: Car): CarPub => [Math.round(c.x * 10) / 10, Math.round(c.z * 10) / 10, Math.round(c.h * 100) / 100, Math.round(c.dist)];

export const isPub = (p: unknown): p is CarPub =>
  Array.isArray(p) && p.length === 4 && p.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 1e6);

/** After the first car is home, the others get this long. */
export const FINISH_WAIT_MS = 30_000;

export interface VsGame {
  phase: "lobby" | "race" | "results";
  track: TrackId;
  laps: number;
  /** Goes up with every race, so late messages from the last one are ignored. */
  race: number;
  /** Everyone who was in the room, by id. */
  names: Record<string, string>;
  /** Who is in the current race (on the grid when it started), in grid order. */
  racers: string[];
  /** Race times, ms. */
  finish: Record<string, number>;
  /** When the race closes (first finisher + FINISH_WAIT_MS). 0 = nobody home yet. */
  endsAt: number;
}

/** The state everyone sees. Nothing secret in a race, so it is the game plus the cars. */
export interface VsState {
  phase: VsGame["phase"];
  track: TrackId;
  laps: number;
  race: number;
  names: Record<string, string>;
  racers: string[];
  finish: Record<string, number>;
  /** ms until the race closes, 0 = no deadline yet. */
  msLeft: number;
  cars: Record<string, CarPub>;
}

export type VsAction = { t: "pos"; r: number; p: CarPub } | { t: "fin"; r: number; ms: number };

export function vsCreate(track: TrackId, laps: number, players: readonly RoomPlayer[] = []): VsGame {
  return vsAddPlayers({ phase: "lobby", track, laps, race: 0, names: {}, racers: [], finish: {}, endsAt: 0 }, players);
}

export function vsAddPlayers(g: VsGame, players: readonly RoomPlayer[]): VsGame {
  let names = g.names;
  for (const p of players)
    if (names[p.id] !== p.name) {
      if (names === g.names) names = { ...g.names };
      names[p.id] = p.name;
    }
  return names === g.names ? g : { ...g, names };
}

/** A new race with everyone in the room on the grid (`ids`, host first). */
export function vsStart(g: VsGame, ids: readonly string[], track = g.track, laps = g.laps): VsGame {
  return { ...g, phase: "race", track, laps, race: g.race + 1, racers: [...new Set(ids)].filter((id) => g.names[id] !== undefined).slice(0, 12), finish: {}, endsAt: 0 };
}

/** A finish time from a racer. Ignored when it is from another race, not plausible, or already in. */
export function vsFinish(g: VsGame, id: string, a: { r: number; ms: number }, now: number, minMs: number): VsGame {
  if (g.phase !== "race" || a.r !== g.race || !g.racers.includes(id) || g.finish[id] !== undefined) return g;
  if (typeof a.ms !== "number" || !Number.isFinite(a.ms) || a.ms < minMs || a.ms > MAX_MS) return g;
  return { ...g, finish: { ...g.finish, [id]: Math.round(a.ms) }, endsAt: g.endsAt || now + FINISH_WAIT_MS };
}

/** Everyone still in the room (`here`) who is racing has finished. */
export function vsAllFinished(g: VsGame, here: readonly string[]): boolean {
  if (g.phase !== "race") return false;
  const left = g.racers.filter((id) => here.includes(id));
  return left.length > 0 && left.every((id) => g.finish[id] !== undefined);
}

export const vsEnd = (g: VsGame): VsGame => (g.phase === "race" ? { ...g, phase: "results" } : g);
export const vsToLobby = (g: VsGame): VsGame => ({ ...g, phase: "lobby", finish: {}, endsAt: 0, racers: [] });

export function vsPublic(g: VsGame, cars: Record<string, CarPub>, now: number): VsState {
  const shown: Record<string, CarPub> = {};
  if (g.phase === "race") for (const id of g.racers) if (cars[id]) shown[id] = cars[id];
  return {
    phase: g.phase,
    track: g.track,
    laps: g.laps,
    race: g.race,
    names: g.names,
    racers: g.racers,
    finish: g.finish,
    msLeft: g.endsAt ? Math.max(0, g.endsAt - now) : 0,
    cars: shown,
  };
}

export interface Standing {
  id: string;
  name: string;
  rank: number;
  /** Race time, ms (null = not finished). */
  ms: number | null;
  dist: number;
}

/** Finishers by time, then everyone else by how far they got. */
export function standings(s: Pick<VsState, "racers" | "names" | "finish" | "cars">): Standing[] {
  const rows = s.racers.map((id) => ({ id, name: s.names[id] ?? "?", ms: s.finish[id] ?? null, dist: s.cars[id]?.[3] ?? -Infinity, rank: 0 }));
  rows.sort((a, b) => (a.ms !== null && b.ms !== null ? a.ms - b.ms : a.ms !== null ? -1 : b.ms !== null ? 1 : b.dist - a.dist));
  rows.forEach((r, i) => (r.rank = i + 1));
  return rows;
}

export function parseState(v: unknown): VsState | null {
  const s = v as VsState | null;
  if (!s || typeof s !== "object" || !["lobby", "race", "results"].includes(s.phase) || typeof s.race !== "number" || !Array.isArray(s.racers)) return null;
  if (!s.names || !s.finish || !s.cars || typeof s.cars !== "object") return null;
  return s;
}

/** Car colours by grid slot. */
export const CAR_COLORS = [0xf2c94c, 0x56ccf2, 0xeb5757, 0x6fcf97, 0xbb6bd9, 0xf2994a, 0xffffff, 0x2f80ed, 0xff7eb6, 0x9be15d, 0x8d6e63, 0x90a4ae];
