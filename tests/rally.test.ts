import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RALLY } from "../src/minigames/rally";
import {
  LAPS,
  MAX_MS,
  NO_INPUT,
  WALL,
  botInput,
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
    const sql = readFileSync("supabase/migrations/20261130120000_rally.sql", "utf8");
    const boards = RALLY[0].boards;
    expect(boards.map((b) => b.id)).toEqual(TRACK_DEFS.map((d) => boardOf(d.id)));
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
