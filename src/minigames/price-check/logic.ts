/* Schätzboss: the rules. Pure functions only (tested in tests/price-check.test.ts). */
import type { RoomPlayer } from "../room/types";

export type PriceCat = "gaming" | "tech" | "everyday" | "sales" | "deals" | "history";

export interface PriceItem {
  /** Stable, unique. */
  id: string;
  cat: PriceCat;
  emoji: string;
  name: string;
  /** What exactly and when, e.g. "US launch, 2006". */
  detail: string;
  /** US dollars. */
  price: number;
  fact?: string;
}

export const CAT_LABEL: Record<PriceCat, string> = {
  gaming: "Gaming",
  tech: "Gadgets",
  everyday: "Everyday",
  sales: "Famous sales",
  deals: "Big deals",
  history: "History",
};

/* ---------- solo ---------- */

export const SOLO_COUNT = 10;
export const SOLO_SECONDS = 30;
/** Most points for one item (a perfect guess). */
export const ITEM_MAX = 1000;
/** Highest possible solo score. MUST MATCH the migration (minigame_games 'price-check-solo'). */
export const SOLO_MAX = SOLO_COUNT * ITEM_MAX;
/** Versus only: extra points for the closest guess on each item. */
export const CLOSEST_BONUS = 250;

/* ---------- guesses ---------- */

const UNITS: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mil: 1e6, mill: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, trillion: 1e12 };
/** Guesses above this are refused (the biggest price is far below it). */
export const MAX_GUESS = 1e13;

/**
 * Reads a typed guess: "499", "$1,599.99", "1.5k", "2 million", "44b", "0.78". Commas are thousands separators.
 * Returns null for anything that isn't a positive amount.
 */
export function parseGuess(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/[$,\s]/g, "").replace(/usd$|dollars?$/, "");
  const m = /^(\d+(?:\.\d+)?|\.\d+)([a-z]*)$/.exec(t);
  if (!m) return null;
  const unit = m[2] ? UNITS[m[2]] : 1;
  if (!unit) return null;
  const v = Number(m[1]) * unit;
  if (!Number.isFinite(v) || v <= 0 || v > MAX_GUESS) return null;
  return Math.round(v * 100) / 100;
}

/**
 * Points for a guess. Measured as a ratio, so $10 off a $20 item counts as much as $1 billion off a $2 billion deal.
 * Exact = 1000, 10 % off ≈ 930, half or double = 500, a quarter or 4x (and worse) = 0.
 */
export function guessPoints(guess: number, price: number): number {
  if (!(guess > 0) || !(price > 0)) return 0;
  const off = Math.abs(Math.log2(guess / price));
  return Math.round(ITEM_MAX * Math.max(0, 1 - off / 2));
}

/** How far off, as a signed percent of the real price (+25 = guessed 25% too high). */
export const percentOff = (guess: number, price: number) => Math.round(((guess - price) / price) * 100);

/** "$0.78", "$499", "$499.99", "$5,275,000". */
export function formatUsd(n: number): string {
  const cents = Math.round(n * 100) % 100 !== 0 && n < 100_000;
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
}

/** A short form for big numbers: "$5.28 million", "$44 billion". Same as formatUsd below a million. */
export function formatShort(n: number): string {
  for (const [v, word] of [
    [1e12, "trillion"],
    [1e9, "billion"],
    [1e6, "million"],
  ] as const) {
    if (n >= v) return "$" + Number((n / v).toFixed(2)).toLocaleString("en-US") + " " + word;
  }
  return formatUsd(n);
}

/** One line on how close a guess was. */
export function closeness(guess: number, price: number): string {
  const p = percentOff(guess, price);
  if (p === 0) return "Spot on";
  return `${Math.abs(p).toLocaleString("en-US")}% too ${p > 0 ? "high" : "low"}`;
}

/* ---------- picking items ---------- */

/** Small seeded random (mulberry32), so a round can be rebuilt from its seed in tests. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: readonly T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** `count` items from the categories picked, not seen on this device first. An empty category list means all. */
export function pickItems(items: readonly PriceItem[], count: number, cats: readonly PriceCat[], seen: ReadonlySet<string>, rand: () => number): PriceItem[] {
  const pool = items.filter((i) => cats.length === 0 || cats.includes(i.cat));
  const fresh = shuffle(
    pool.filter((i) => !seen.has(i.id)),
    rand,
  );
  const old = shuffle(
    pool.filter((i) => seen.has(i.id)),
    rand,
  );
  return [...fresh, ...old].slice(0, count);
}

/** The seen list after a round; starts over once everything in the pool was seen. */
export function markSeen(seen: readonly string[], picked: readonly string[], poolIds: readonly string[]): string[] {
  const next = [...new Set([...seen, ...picked])];
  return poolIds.every((id) => next.includes(id)) ? [...picked] : next;
}

export function parseSeen(raw: string | null): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-500) : [];
  } catch {
    return [];
  }
}

/* =====================================================================================
   Versus (live room). The host's browser keeps VsGame (with the prices); players only see vsPublic(game).
   ===================================================================================== */

export type VsPhase = "lobby" | "guess" | "reveal" | "ended";

export interface VsGuess {
  value: number;
  points: number;
}

export interface VsGame {
  phase: VsPhase;
  items: PriceItem[];
  index: number;
  seconds: number;
  /** Date.now() when guessing ends. */
  endsAt: number;
  /** Guesses for the current item, by player id. Points are filled in at the reveal. */
  guesses: Record<string, VsGuess>;
  scores: Record<string, number>;
  names: Record<string, string>;
}

/** What everyone in the room sees. The price only arrives with the reveal. */
export interface VsState {
  phase: VsPhase;
  index: number;
  total: number;
  seconds: number;
  /** Time left to guess when this state was sent (players count down from when it arrives). */
  msLeft: number;
  item: { id: string; emoji: string; name: string; detail: string; cat: PriceCat } | null;
  /** Who has guessed the current item. */
  answered: string[];
  scores: Record<string, number>;
  names: Record<string, string>;
  reveal: { price: number; fact?: string; guesses: Record<string, VsGuess>; closest: string[] } | null;
}

export type VsAction = { type: "guess"; value: number };

export function vsCreate(items: PriceItem[], seconds: number, players: readonly RoomPlayer[] = []): VsGame {
  return vsAddPlayers({ phase: "lobby", items, index: 0, seconds, endsAt: 0, guesses: {}, scores: {}, names: {} }, players);
}

/** Everyone in the room gets a score line; late joiners start at 0, names stay up to date. */
export function vsAddPlayers(g: VsGame, players: readonly RoomPlayer[]): VsGame {
  let changed = false;
  const scores = { ...g.scores };
  const names = { ...g.names };
  for (const p of players) {
    if (!(p.id in scores)) {
      scores[p.id] = 0;
      changed = true;
    }
    if (names[p.id] !== p.name) {
      names[p.id] = p.name;
      changed = true;
    }
  }
  return changed ? { ...g, scores, names } : g;
}

export function vsStart(g: VsGame, now: number): VsGame {
  if (g.items.length === 0) return g;
  const scores = Object.fromEntries(Object.keys(g.scores).map((id) => [id, 0]));
  return { ...g, phase: "guess", index: 0, endsAt: now + g.seconds * 1000, guesses: {}, scores };
}

/** A player's guess. Only while guessing, before the time is up, once per item, and only from players in the game. */
export function vsGuess(g: VsGame, from: RoomPlayer, a: VsAction, now: number): VsGame {
  if (g.phase !== "guess" || now > g.endsAt || !a || a.type !== "guess") return g;
  if (!(from.id in g.scores) || from.id in g.guesses) return g;
  const value = typeof a.value === "number" && Number.isFinite(a.value) && a.value > 0 && a.value <= MAX_GUESS ? a.value : 0;
  if (!value) return g;
  return { ...g, guesses: { ...g.guesses, [from.id]: { value, points: 0 } } };
}

export const vsAllGuessed = (g: VsGame, ids: readonly string[]) => g.phase === "guess" && ids.length > 0 && ids.every((id) => id in g.guesses);

/** The ids with the closest guess (by ratio, like the points). Ties share it. */
export function closestIds(guesses: Readonly<Record<string, VsGuess>>, price: number): string[] {
  let best = Infinity;
  let ids: string[] = [];
  for (const [id, gs] of Object.entries(guesses)) {
    const off = Math.round(Math.abs(Math.log2(gs.value / price)) * 1e9);
    if (off < best) {
      best = off;
      ids = [id];
    } else if (off === best) ids.push(id);
  }
  return ids;
}

/** Ends guessing: points for every guess, the bonus for the closest. */
export function vsReveal(g: VsGame): VsGame {
  if (g.phase !== "guess") return g;
  const item = g.items[g.index];
  const closest = closestIds(g.guesses, item.price);
  const guesses: Record<string, VsGuess> = {};
  const scores = { ...g.scores };
  for (const [id, gs] of Object.entries(g.guesses)) {
    const points = guessPoints(gs.value, item.price) + (closest.includes(id) ? CLOSEST_BONUS : 0);
    guesses[id] = { value: gs.value, points };
    scores[id] = (scores[id] ?? 0) + points;
  }
  return { ...g, phase: "reveal", guesses, scores };
}

export function vsNext(g: VsGame, now: number): VsGame {
  if (g.phase !== "reveal") return g;
  if (g.index + 1 >= g.items.length) return { ...g, phase: "ended" };
  return { ...g, phase: "guess", index: g.index + 1, endsAt: now + g.seconds * 1000, guesses: {} };
}

export const vsEnd = (g: VsGame): VsGame => (g.phase === "lobby" ? g : { ...g, phase: "ended" });

export function vsPublic(g: VsGame, now: number): VsState {
  const item = g.items[g.index];
  const showItem = (g.phase === "guess" || g.phase === "reveal") && !!item;
  return {
    phase: g.phase,
    index: g.index,
    total: g.items.length,
    seconds: g.seconds,
    msLeft: g.phase === "guess" ? Math.max(0, g.endsAt - now) : 0,
    item: showItem ? { id: item.id, emoji: item.emoji, name: item.name, detail: item.detail, cat: item.cat } : null,
    answered: g.phase === "guess" ? Object.keys(g.guesses) : [],
    scores: g.scores,
    names: g.names,
    reveal: g.phase === "reveal" && item ? { price: item.price, fact: item.fact, guesses: g.guesses, closest: closestIds(g.guesses, item.price) } : null,
  };
}

/** Reads the host's saved game back after a refresh (sessionStorage). Anything odd = start over. */
export function parseSavedGame(raw: string | null): VsGame | null {
  try {
    const v = JSON.parse(raw ?? "null") as VsGame | null;
    if (!v || !Array.isArray(v.items) || typeof v.index !== "number" || !["lobby", "guess", "reveal", "ended"].includes(v.phase)) return null;
    if (typeof v.scores !== "object" || typeof v.names !== "object" || typeof v.guesses !== "object") return null;
    return v;
  } catch {
    return null;
  }
}
