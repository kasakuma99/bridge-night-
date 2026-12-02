/* Speedington City Hot Seat: the rules (pure functions, tested in tests/rally.test.ts). Played online in a room:
   one player drives at a time on their own device, everyone else watches that car live.

   Like Trackmania Turbo's Hot Seat:
   - Everyone gets the same tank of fuel for the whole game. It burns while you drive (restarts too), and how
     much you get follows the track: a longer track, more fuel (tankFor()).
   - Opening: everyone drives once, in a shuffled order, until their first finished run.
   - Then the player in last place drives and has to beat the time of the player just above them. Beat it and the
     wheel goes to the player you pushed down, who is last now. A run that doesn't beat it: go again.
   - Out of fuel you still finish the run you're on (a last chance). Not good enough, or restarting on an empty
     tank, and you're out. The last one left wins.

   The host's browser keeps the game. The driver's device runs the car and its fuel, and tells the host where the
   car is, every finished run, and when the turn is over; the host decides who drives next. */
import type { RoomPlayer } from "../room/types";
import { MAX_MS, type Track } from "./logic";
import { SCENERY, SIZES, type GenOpts } from "./gen";

/** A rough pace for the tank: metres per second on a generated track. */
const PACE = 24;
/** The tank holds this many times the time a lap or run takes at that pace. */
const TANK_RUNS = 3;

/** Fuel for one player for the whole game, ms: follows the track's length, in steps of 5 s, 45 s to 5 minutes. */
export function tankFor(t: Pick<Track, "length">, laps = 1): number {
  const s = ((t.length * laps) / PACE) * TANK_RUNS;
  return Math.min(300, Math.max(45, Math.round(s / 5) * 5)) * 1000;
}

/** Where the driver's car is: [x, z, h, run time ms, fuel left ms, drifting 0/1, run number]. */
export type HsPub = [number, number, number, number, number, number, number];

export const isHsPub = (p: unknown): p is HsPub =>
  Array.isArray(p) && p.length === 7 && p.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 1e7);

export interface HsGame {
  phase: "lobby" | "play" | "results";
  gen: GenOpts;
  /** Goes up with every turn, so late messages from the last one are ignored. */
  turn: number;
  names: Record<string, string>;
  /** Who is in this game, in the opening order. */
  order: string[];
  stage: "opening" | "duel";
  driver: string | null;
  /** In the duel: who the driver has to beat, and their time when the turn began (it doesn't move during the turn). */
  beat: { id: string; ms: number } | null;
  /** Full tank, ms. */
  tank: number;
  /** Fuel left, ms. */
  fuel: Record<string, number>;
  /** Best finished run, ms. */
  best: Record<string, number>;
  /** Knocked out, first out first. */
  out: string[];
  winner: string | null;
}

/** What everyone sees: the game, the driver's car, and a tag so a join link can tell Hot Seat from Versus. */
export interface HsState extends HsGame {
  mode: "hotseat";
  car: HsPub | null;
}

export type HsAction = { t: "pos"; turn: number; p: HsPub } | { t: "run"; turn: number; ms: number } | { t: "end"; turn: number; fuel: number; best: number | null };

export function hsCreate(gen: GenOpts, players: readonly RoomPlayer[] = []): HsGame {
  return hsAddPlayers({ phase: "lobby", gen, turn: 0, names: {}, order: [], stage: "opening", driver: null, beat: null, tank: 0, fuel: {}, best: {}, out: [], winner: null }, players);
}

export function hsAddPlayers(g: HsGame, players: readonly RoomPlayer[]): HsGame {
  let names = g.names;
  for (const p of players)
    if (names[p.id] !== p.name) {
      if (names === g.names) names = { ...g.names };
      names[p.id] = p.name;
    }
  return names === g.names ? g : { ...g, names };
}

function shuffle<T>(xs: T[], seed: number): T[] {
  const a = [...xs];
  let s = seed >>> 0 || 1;
  for (let i = a.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A new game with everyone in the room (`ids`), a full tank each. */
export function hsStart(g: HsGame, ids: readonly string[], tank: number, seed = Date.now()): HsGame {
  const order = shuffle(
    [...new Set(ids)].filter((id) => g.names[id] !== undefined),
    seed,
  ).slice(0, 12);
  return {
    ...g,
    phase: "play",
    turn: g.turn + 1,
    order,
    stage: "opening",
    driver: order[0] ?? null,
    beat: null,
    tank,
    fuel: Object.fromEntries(order.map((id) => [id, tank])),
    best: {},
    out: [],
    winner: null,
  };
}

export interface HsRow {
  id: string;
  name: string;
  best: number | null;
  fuel: number;
  out: boolean;
  /** 1 = leading; the ones knocked out after everyone still in. */
  rank: number;
}

/** Still in, by best time (no time yet: last, in opening order); then the ones knocked out, last out first. */
export function hsStandings(g: Pick<HsGame, "order" | "names" | "best" | "fuel" | "out">): HsRow[] {
  const row = (id: string) => ({ id, name: g.names[id] ?? "?", best: g.best[id] ?? null, fuel: g.fuel[id] ?? 0, out: g.out.includes(id), rank: 0 });
  const inn = g.order.filter((id) => !g.out.includes(id)).map(row);
  inn.sort((a, b) => (a.best !== null && b.best !== null ? a.best - b.best : a.best !== null ? -1 : b.best !== null ? 1 : g.order.indexOf(a.id) - g.order.indexOf(b.id)));
  const rows = [...inn, ...[...g.out].reverse().map(row)];
  rows.forEach((r, i) => (r.rank = i + 1));
  return rows;
}

/** In the duel: the player the driver has to beat (the one just above them), with their time. */
export const hsTarget = (g: HsGame): { id: string; ms: number } | null => (g.phase === "play" && g.stage === "duel" ? g.beat : null);

/** A finished run from the driver: their best if it is better. */
export function hsRun(g: HsGame, id: string, a: { turn: number; ms: number }, minMs: number): HsGame {
  if (g.phase !== "play" || id !== g.driver || a.turn !== g.turn) return g;
  if (typeof a.ms !== "number" || !Number.isFinite(a.ms) || a.ms < minMs || a.ms > MAX_MS) return g;
  const old = g.best[id];
  if (old !== undefined && old <= a.ms) return g;
  return { ...g, best: { ...g.best, [id]: Math.round(a.ms) } };
}

/** The last player still in drives; one left (or nobody) ends the game. */
function nextDuel(g: HsGame): HsGame {
  const inn = hsStandings(g).filter((r) => !r.out);
  if (inn.length <= 1) return { ...g, phase: "results", driver: null, beat: null, winner: inn[0]?.id ?? hsStandings(g)[0]?.id ?? null, turn: g.turn + 1 };
  const above = inn[inn.length - 2];
  return { ...g, stage: "duel", driver: inn[inn.length - 1].id, beat: above.best !== null ? { id: above.id, ms: above.best } : null, turn: g.turn + 1 };
}

/** The driver's turn is over (their device says so): fuel left, and their best run (in case a "run" got lost). */
export function hsEndTurn(g: HsGame, id: string, a: { turn: number; fuel: number; best: number | null }, minMs: number): HsGame {
  if (g.phase !== "play" || id !== g.driver || a.turn !== g.turn) return g;
  let x = a.best !== null ? hsRun(g, id, { turn: a.turn, ms: a.best }, minMs) : g;
  const fuel = Math.max(0, Math.min(x.fuel[id] ?? 0, Number.isFinite(a.fuel) ? a.fuel : 0));
  x = { ...x, fuel: { ...x.fuel, [id]: fuel } };
  if (x.stage === "opening") {
    // no time and no fuel left: out already
    if (x.best[id] === undefined && fuel <= 0) x = { ...x, out: [...x.out, id] };
    const k = x.order.indexOf(id);
    const next = x.order.slice(k + 1).find((p) => !x.out.includes(p));
    return next ? { ...x, driver: next, beat: null, turn: x.turn + 1 } : nextDuel(x);
  }
  // the duel: beat the one above, or you're out
  const target = g.beat;
  const mine = x.best[id];
  const beat = mine !== undefined && (target === null || mine < target.ms);
  if (!beat) x = { ...x, out: [...x.out, id] };
  return nextDuel(x);
}

/** Players who left the room are out; if it was the driver, the wheel moves on. */
export function hsDrop(g: HsGame, here: readonly string[]): HsGame {
  if (g.phase !== "play") return g;
  const gone = g.order.filter((id) => !here.includes(id) && !g.out.includes(id));
  if (!gone.length) return g;
  let x: HsGame = { ...g, out: [...g.out, ...gone] };
  if (g.driver && gone.includes(g.driver)) {
    if (x.stage === "opening") {
      const k = x.order.indexOf(g.driver);
      const next = x.order.slice(k + 1).find((p) => !x.out.includes(p));
      x = next ? { ...x, driver: next, beat: null, turn: x.turn + 1 } : nextDuel(x);
    } else x = nextDuel(x);
  } else if (x.stage === "duel" && hsStandings(x).filter((r) => !r.out).length <= 1) x = nextDuel(x);
  return x;
}

export const hsToLobby = (g: HsGame): HsGame => ({ ...g, phase: "lobby", driver: null, winner: null });

export const hsPublic = (g: HsGame, car: HsPub | null): HsState => ({ ...g, mode: "hotseat", car: g.phase === "play" ? car : null });

export function isHsState(v: unknown): v is HsState {
  const s = v as HsState | null;
  if (!s || typeof s !== "object" || s.mode !== "hotseat" || !["lobby", "play", "results"].includes(s.phase)) return false;
  if (!s.gen || typeof s.gen.seed !== "number" || !SIZES.some((z) => z.id === s.gen.size) || !(s.gen.scenery in SCENERY)) return false;
  if (!Array.isArray(s.order) || !Array.isArray(s.out) || !s.names || !s.best || !s.fuel || typeof s.turn !== "number") return false;
  return s.car === null || s.car === undefined || isHsPub(s.car);
}

