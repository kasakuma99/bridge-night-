import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RALLY } from "../src/minigames/rally";
import {
  BOOST,
  CAR,
  LAPS,
  LAP_CHOICES,
  MAX_MS,
  NO_INPUT,
  WALL,
  botInput,
  collide,
  formatTime,
  ghostAt,
  ghostPush,
  lateral,
  minRaceMs,
  nearest,
  newCar,
  parseGhost,
  parseState,
  pubOf,
  respawn,
  speedOf,
  standings,
  stepCar,
  vsAddPlayers,
  vsAllFinished,
  vsCreate,
  vsEnd,
  vsFinish,
  vsPublic,
  vsStart,
  vsToLobby,
  type Car,
  type CarPub,
} from "../src/minigames/rally/logic";
import { TRACK_DEFS, boardOf, getTrack } from "../src/minigames/rally/tracks";
import { SIZES, codeOf, generate, trackClear } from "../src/minigames/rally/gen";
import { hsCreate, hsDrop, hsEndTurn, hsRun, hsStandings, hsStart, hsTarget, isHsState, hsPublic, tankFor, type HsGame } from "../src/minigames/rally/hotseatLogic";

const A = { id: "a", name: "Ann" };
const B = { id: "b", name: "Bob" };
const C = { id: "c", name: "Cy" };

function drive(trackId: (typeof TRACK_DEFS)[number]["id"], maxS = 400) {
  const t = getTrack(trackId);
  const c = newCar(t, 0);
  let worstLat = 0;
  for (let k = 0; k < maxS * 60 && c.finished === null; k++) {
    stepCar(t, c, botInput(t, c), 1 / 60);
    worstLat = Math.max(worstLat, Math.abs(lateral(t, nearest(t, c.x, c.z), c.x, c.z)));
  }
  return { t, c, worstLat };
}

describe("rally tracks", () => {
  it.each(TRACK_DEFS.map((d) => d.id))("%s: no two parts are close enough for their barriers to touch", (id) => {
    const t = getTrack(id);
    for (let i = 0; i < t.n; i += 2)
      for (let j = i + 2; j < t.n; j += 2) {
        const arc = Math.min(Math.abs(t.s[i] - t.s[j]), t.length - Math.abs(t.s[i] - t.s[j]));
        if (arc < 90) continue;
        expect(Math.hypot(t.xs[i] - t.xs[j], t.zs[i] - t.zs[j])).toBeGreaterThan(2 * WALL + 4);
      }
  });

  it.each(TRACK_DEFS.map((d) => d.id))("%s: the test driver gets round three laps, inside the barrier", (id) => {
    const { t, c, worstLat } = drive(id);
    expect(c.finished).not.toBeNull();
    expect(c.laps).toHaveLength(LAPS);
    expect(c.laps.reduce((a, b) => a + b, 0)).toBeCloseTo(c.finished!, -1);
    expect(c.finished!).toBeGreaterThan(minRaceMs(t));
    expect(c.finished!).toBeLessThan(MAX_MS);
    expect(worstLat).toBeLessThanOrEqual(WALL + 0.01);
  });

  it("standing still on the grid goes nowhere and counts no lap", () => {
    const t = getTrack("meadow");
    const c = newCar(t, 3);
    for (let k = 0; k < 600; k++) stepCar(t, c, NO_INPUT, 1 / 60);
    expect(c.lap).toBe(0);
    expect(c.dist).toBeLessThan(0);
  });

  it("driving backwards over the line is not a lap", () => {
    const t = getTrack("meadow");
    const c = newCar(t, 0);
    c.h += Math.PI;
    for (let k = 0; k < 60 * 20; k++) stepCar(t, c, { ...NO_INPUT, gas: true }, 1 / 60);
    expect(c.lap).toBe(0);
    expect(c.wrongT).toBeGreaterThan(1);
  });

  it("respawn puts the car back on the centre line, facing forward", () => {
    const t = getTrack("canyon");
    const c: Car = newCar(t, 0);
    c.x += 10;
    c.vx = 20;
    respawn(t, c);
    expect(Math.abs(lateral(t, c.idx, c.x, c.z))).toBeLessThan(0.01);
    expect(c.vx).toBe(0);
  });

  it("boards match the migration", () => {
    const sql = ["20261130120000_rally.sql", "20261201120000_rally_laps.sql"].map((f) => readFileSync(`supabase/migrations/${f}`, "utf8")).join("\n");
    const boards = RALLY[0].boards;
    expect(boards.map((b) => b.id)).toEqual(TRACK_DEFS.flatMap((d) => LAP_CHOICES.map((n) => boardOf(d.id, n))));
    expect(boardOf("meadow")).toBe("rally-meadow"); // three laps keeps the first board, and its times
    expect(new Set(boards.map((b) => b.id)).size).toBe(boards.length);
    for (const b of boards) {
      expect(b.lowerIsBetter).toBe(true);
      expect(b.maxScore).toBe(MAX_MS);
      expect(sql).toContain(`('${b.id}', ${MAX_MS}, true)`);
      expect(b.format?.(83456)).toBe("1:23.456");
    }
  });
});

describe("rally times and ghosts", () => {
  it("formats times", () => {
    expect(formatTime(0)).toBe("0:00.000");
    expect(formatTime(61005)).toBe("1:01.005");
    expect(formatTime(-1)).toBe("-:--.---");
  });

  it("a ghost replays where the car was", () => {
    const t = getTrack("meadow");
    const c = newCar(t, 0);
    const f: number[] = [];
    for (let k = 0; k < 60 * 5; k++) {
      while (f.length / 3 <= c.t / 0.1) ghostPush(f, c);
      stepCar(t, c, botInput(t, c), 1 / 60);
    }
    const g = parseGhost(JSON.stringify({ track: "meadow", ms: 1000, f }), "meadow")!;
    expect(g).not.toBeNull();
    const at = ghostAt(g, 2)!;
    expect(Math.hypot(at.x - f[60], at.z - f[61])).toBeLessThan(0.2);
    expect(ghostAt(g, 999)).toBeNull();
    expect(parseGhost(JSON.stringify({ track: "canyon", ms: 1, f }), "meadow")).toBeNull();
    expect(parseGhost("{broken", "meadow")).toBeNull();
  });
});

describe("rally versus", () => {
  const P = (d: number): CarPub => [0, 0, 0, d];

  it("starts a race with everyone in the room, host first", () => {
    let g = vsCreate("canyon", 3, [A, B]);
    g = vsAddPlayers(g, [C]);
    g = vsStart(g, ["a", "b", "c", "zz"]);
    expect(g.phase).toBe("race");
    expect(g.race).toBe(1);
    expect(g.racers).toEqual(["a", "b", "c"]);
  });

  it("takes plausible finish times once, from racers of this race only", () => {
    const min = minRaceMs(getTrack("meadow"));
    let g = vsStart(vsCreate("meadow", 3, [A, B, C]), ["a", "b"]);
    g = vsFinish(g, "b", { r: g.race, ms: 100 }, 1000, min); // too fast
    expect(g.finish.b).toBeUndefined();
    g = vsFinish(g, "b", { r: 0, ms: 120000 }, 1000, min); // old race
    expect(g.finish.b).toBeUndefined();
    g = vsFinish(g, "c", { r: g.race, ms: 120000 }, 1000, min); // not on the grid
    expect(g.finish.c).toBeUndefined();
    g = vsFinish(g, "b", { r: g.race, ms: 120000 }, 1000, min);
    expect(g.finish.b).toBe(120000);
    expect(g.endsAt).toBe(31000);
    g = vsFinish(g, "b", { r: g.race, ms: 110000 }, 2000, min);
    expect(g.finish.b).toBe(120000);
    expect(vsAllFinished(g, ["a", "b"])).toBe(false);
    expect(vsAllFinished(g, ["b"])).toBe(true); // a left
    g = vsFinish(g, "a", { r: g.race, ms: 118000 }, 3000, min);
    expect(vsAllFinished(g, ["a", "b"])).toBe(true);
    expect(vsEnd(g).phase).toBe("results");
    expect(vsToLobby(vsEnd(g))).toMatchObject({ phase: "lobby", finish: {}, racers: [] });
  });

  it("ranks finishers by time, then the rest by distance", () => {
    let g = vsStart(vsCreate("meadow", 3, [A, B, C]), ["a", "b", "c"]);
    g = vsFinish(g, "c", { r: 1, ms: 130000 }, 0, 0);
    const s = vsPublic(g, { a: P(500), b: P(900), c: P(3300), x: P(1) }, 5000);
    expect(Object.keys(s.cars)).toEqual(["a", "b", "c"]);
    expect(s.msLeft).toBe(25000);
    expect(standings(s).map((r) => [r.id, r.rank])).toEqual([
      ["c", 1],
      ["b", 2],
      ["a", 3],
    ]);
    expect(parseState(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parseState({ phase: "nope" })).toBeNull();
  });

  it("rounds what it sends", () => {
    const t = getTrack("meadow");
    const c = newCar(t, 0);
    c.x = 1.23456;
    expect(pubOf(c)[0]).toBe(1.2);
  });
});

describe("rally boost pads", () => {
  it.each(TRACK_DEFS.map((d) => d.id))("%s: has pads on the road", (id) => {
    const t = getTrack(id);
    expect(t.pads.length).toBeGreaterThan(0);
    for (const p of t.pads) expect(Math.abs(p.lat)).toBeLessThan(5);
  });

  it("driving over a pad boosts you past the normal top speed", () => {
    const t = getTrack("meadow");
    const c = newCar(t, 0);
    respawn(t, c); // on the centre line: the first pad is on it, down the start straight
    let boosted = false;
    let top = 0;
    for (let k = 0; k < 60 * 30; k++) {
      if (stepCar(t, c, { ...NO_INPUT, gas: true }, 1 / 60).includes("boost")) boosted = true;
      top = Math.max(top, speedOf(c));
      if (c.dist > 140) break;
    }
    expect(boosted).toBe(true);
    expect(top).toBeGreaterThan(CAR.vmax * 0.6);
    expect(top).toBeLessThanOrEqual(CAR.vmax * BOOST.top + 0.5);
  });

  it("a boost wears off", () => {
    const t = getTrack("meadow");
    const c = newCar(t, 0);
    c.boost = BOOST.time;
    for (let k = 0; k < 60 * 3; k++) stepCar(t, c, NO_INPUT, 1 / 60);
    expect(c.boost).toBe(0);
  });
});

describe("rally collisions", () => {
  it("pushes your car out of another and slows you when you ram it", () => {
    const t = getTrack("meadow");
    const c = newCar(t, 0);
    c.vx = Math.sin(c.h) * 30;
    c.vz = Math.cos(c.h) * 30;
    // a stopped car 3 m ahead, nose to tail overlapping
    const o = { x: c.x + Math.sin(c.h) * 3, z: c.z + Math.cos(c.h) * 3, h: c.h, vx: 0, vz: 0 };
    const hit = collide(c, o);
    expect(hit).toBeGreaterThan(25);
    expect(speedOf(c)).toBeLessThan(15);
    expect(collide(c, o)).toBe(0); // pushed clear
  });

  it("cars side by side on the grid don't touch", () => {
    const t = getTrack("meadow");
    const a = newCar(t, 0);
    const b = newCar(t, 1);
    expect(collide(a, b)).toBe(0);
  });

  it("each side takes half: a car alongside at the same speed is just nudged", () => {
    const t = getTrack("canyon");
    const c = newCar(t, 0);
    c.vx = Math.sin(c.h) * 20;
    c.vz = Math.cos(c.h) * 20;
    const o = { x: c.x + Math.cos(c.h) * 1.8, z: c.z - Math.sin(c.h) * 1.8, h: c.h, vx: c.vx, vz: c.vz };
    collide(c, o);
    expect(speedOf(c)).toBeCloseTo(20, 0);
  });
});

describe("rally speed", () => {
  it("speed from a boost lasts down a straight, and turning scrubs it off", () => {
    const t = getTrack("meadow");
    const straight = newCar(t, 0);
    const turning = newCar(t, 0);
    for (const c of [straight, turning]) {
      respawn(t, c);
      c.vx = Math.sin(c.h) * CAR.vmax * BOOST.top;
      c.vz = Math.cos(c.h) * CAR.vmax * BOOST.top;
    }
    for (let k = 0; k < 60; k++) {
      stepCar(t, straight, { ...NO_INPUT, gas: true }, 1 / 60);
      stepCar(t, turning, { ...NO_INPUT, gas: true, left: true }, 1 / 60);
    }
    // a second later, still well over the normal top speed going straight
    expect(speedOf(straight)).toBeGreaterThan(CAR.vmax * 1.2);
    expect(speedOf(turning)).toBeLessThan(speedOf(straight) - 8);
  });
});

describe("rally drift", () => {
  const atSpeed = (v: number) => {
    const t = getTrack("meadow");
    const c = newCar(t, 0);
    respawn(t, c);
    c.vx = Math.sin(c.h) * v;
    c.vz = Math.cos(c.h) * v;
    return { t, c };
  };
  const path = (c: Car) => Math.atan2(c.vx, c.vz);

  it("steer and tap the brake at speed: the car slides, turns tighter than on grip, and keeps its speed", () => {
    const grip = atSpeed(38);
    const drift = atSpeed(38);
    const p0 = path(grip.c);
    for (let k = 0; k < 40; k++) {
      stepCar(grip.t, grip.c, { ...NO_INPUT, gas: true, left: true }, 1 / 60);
      // a dab of brake to start it, then gas
      stepCar(drift.t, drift.c, { ...NO_INPUT, gas: k > 8, brake: k <= 8 && k > 3, left: true }, 1 / 60);
    }
    expect(drift.c.drift).toBe(true);
    // sideways: the nose points well inside the way it is going
    expect(Math.abs(drift.c.h - path(drift.c))).toBeGreaterThan(0.2);
    expect(path(drift.c) - p0).toBeGreaterThan(path(grip.c) - p0);
    expect(speedOf(drift.c)).toBeGreaterThan(30);
  });

  it("the drift button works too, and letting go of the steering straightens the car up", () => {
    const { t, c } = atSpeed(36);
    for (let k = 0; k < 30; k++) stepCar(t, c, { ...NO_INPUT, gas: true, right: true, drift: k < 5 }, 1 / 60);
    expect(c.drift).toBe(true);
    for (let k = 0; k < 90; k++) stepCar(t, c, { ...NO_INPUT, gas: true }, 1 / 60);
    expect(c.drift).toBe(false);
  });

  it("no drift when slow, or when not steering", () => {
    const slow = atSpeed(10);
    for (let k = 0; k < 30; k++) stepCar(slow.t, slow.c, { ...NO_INPUT, left: true, drift: true }, 1 / 60);
    expect(slow.c.drift).toBe(false);
    const straight = atSpeed(38);
    for (let k = 0; k < 30; k++) stepCar(straight.t, straight.c, { ...NO_INPUT, brake: true }, 1 / 60);
    expect(straight.c.drift).toBe(false);
  });
});

describe("rally track builder (hot seat)", () => {
  it.each(["s", "m", "l"] as const)("%s: always fits, and the test driver gets to the end", (size) => {
    for (let seed = 1; seed <= 12; seed++) {
      const t = generate({ seed, size, scenery: "canyon" });
      expect(t.def.id.startsWith("gen-plain")).toBe(false);
      expect(t.closed).toBe(false);
      expect(trackClear(t)).toBe(true);
      expect(t.finish).toBeGreaterThan(t.start);
      const c = newCar(t, 0);
      for (let k = 0; k < 300 * 60 && c.finished === null; k++) stepCar(t, c, botInput(t, c), 1 / 60, 1);
      expect(c.finished).not.toBeNull();
    }
  });

  it("the same options give the same track, a new seed a new one", () => {
    const o = { seed: 1234, size: "m", scenery: "city" } as const;
    const a = generate(o);
    const b = generate(o);
    expect(Array.from(a.xs)).toEqual(Array.from(b.xs));
    expect(generate({ ...o, seed: 1235 }).length).not.toBe(a.length);
    expect(SIZES.map((s) => generate({ ...o, size: s.id }).length)).toEqual([...SIZES.map((s) => generate({ ...o, size: s.id }).length)].sort((x, y) => x - y));
    expect(codeOf(1234)).toMatch(/^[0-9A-Z]{4,}$/);
  });

  it("a sprint has a barrier behind the start and after the finish", () => {
    const t = generate({ seed: 7, size: "s", scenery: "canyon" });
    const back = newCar(t, 0);
    back.h += Math.PI;
    for (let k = 0; k < 60 * 10; k++) stepCar(t, back, { ...NO_INPUT, gas: true }, 1 / 60, 1);
    expect(back.idx).toBe(0);
    expect((back.x - t.xs[0]) * t.tx[0] + (back.z - t.zs[0]) * t.tz[0]).toBeGreaterThan(-0.01);
    expect(back.finished).toBeNull();
  });
});

describe("rally hot seat", () => {
  const gen = { seed: 5, size: "m", scenery: "canyon" } as const;
  const P = [A, B, C];
  const TANK = 100_000;
  const start = () => {
    const g = hsStart(hsCreate(gen, P), ["a", "b", "c"], TANK, 42);
    return g;
  };
  /** The driver sets a run and ends the turn with this much fuel left. */
  const turn = (g: HsGame, ms: number | null, fuel: number) => {
    const id = g.driver!;
    let x = ms !== null ? hsRun(g, id, { turn: g.turn, ms }, 1000) : g;
    x = hsEndTurn(x, id, { turn: g.turn, fuel, best: ms }, 1000);
    return x;
  };

  it("fuel follows the track: a longer track, a bigger tank", () => {
    const tanks = SIZES.map((s) => tankFor(generate({ ...gen, size: s.id })));
    expect(tanks[0]).toBeLessThan(tanks[1]);
    expect(tanks[1]).toBeLessThan(tanks[2]);
    for (const t of tanks) expect(t % 5000).toBe(0);
  });

  it("opening: everyone drives once in a shuffled order, then the last one drives against the one above", () => {
    let g = start();
    expect(new Set(g.order)).toEqual(new Set(["a", "b", "c"]));
    const [first, second, third] = g.order;
    expect(g.driver).toBe(first);
    g = turn(g, 40_000, 80_000);
    expect(g.driver).toBe(second);
    g = turn(g, 42_000, 70_000);
    g = turn(g, 45_000, 75_000);
    expect(g.stage).toBe("duel");
    expect(g.driver).toBe(third);
    expect(hsTarget(g)).toEqual({ id: second, ms: 42_000 });
    expect(g.fuel[first]).toBe(80_000);
  });

  it("beat the one above and they drive next; fail and you're out; last one left wins", () => {
    let g = start();
    const [first, second, third] = g.order;
    g = turn(turn(turn(g, 40_000, 80_000), 42_000, 70_000), 45_000, 75_000);
    // third beats second: second is last now and drives
    g = turn(g, 41_000, 50_000);
    expect(g.out).toEqual([]);
    expect(g.driver).toBe(second);
    expect(hsTarget(g)).toEqual({ id: third, ms: 41_000 });
    // second can't beat it: out
    g = turn(g, 41_500, 0);
    expect(g.out).toEqual([second]);
    expect(g.driver).toBe(third);
    expect(hsTarget(g)?.id).toBe(first);
    g = turn(g, null, 0);
    expect(g.phase).toBe("results");
    expect(g.winner).toBe(first);
    expect(hsStandings(g).map((r) => r.id)).toEqual([first, third, second]);
  });

  it("ignores messages from someone who isn't driving, or from an old turn; can't add fuel", () => {
    const g = start();
    const other = g.order[1];
    expect(hsEndTurn(g, other, { turn: g.turn, fuel: 1, best: 1 }, 1000)).toBe(g);
    expect(hsEndTurn(g, g.driver!, { turn: g.turn - 1, fuel: 1, best: 1 }, 1000)).toBe(g);
    expect(hsRun(g, g.driver!, { turn: g.turn, ms: 10 }, 1000)).toBe(g); // too fast to be real
    const x = hsEndTurn(g, g.driver!, { turn: g.turn, fuel: TANK * 5, best: 40_000 }, 1000);
    expect(x.fuel[g.driver!]).toBe(TANK);
  });

  it("someone leaving is out; if they were driving, the wheel moves on", () => {
    const g = start();
    const [first, second] = g.order;
    const x = hsDrop(g, g.order.filter((id) => id !== first));
    expect(x.out).toEqual([first]);
    expect(x.driver).toBe(second);
    expect(x.turn).toBe(g.turn + 1);
  });

  it("the state says it is Hot Seat (so a join link opens the right screen)", () => {
    const s = hsPublic(start(), [1, 2, 0.5, 1000, 9000, 0, 0]);
    expect(isHsState(JSON.parse(JSON.stringify(s)))).toBe(true);
    expect(isHsState(vsPublic(vsCreate("meadow", 3), {}, 0))).toBe(false);
  });
});
