import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRICE_CHECK } from "../src/minigames/price-check";
import { ITEMS } from "../src/minigames/price-check/items";
import { ITEM_IMAGES } from "../src/minigames/price-check/images";
import {
  CAT_LABEL,
  CLOSEST_BONUS,
  SOLO_COUNT,
  SOLO_MAX,
  closeness,
  closestIds,
  formatShort,
  formatUsd,
  guessPoints,
  markSeen,
  parseGuess,
  pickItems,
  rng,
  vsAllGuessed,
  vsCreate,
  vsGuess,
  vsNext,
  vsPublic,
  vsReveal,
  vsStart,
} from "../src/minigames/price-check/logic";

const A = { id: "a", name: "Ann" };
const B = { id: "b", name: "Bob" };

describe("price check", () => {
  it("has one solo board that matches its migration", () => {
    const def = PRICE_CHECK[0];
    expect(def.id).toBe("price-check");
    expect(def.boards).toEqual([{ id: "price-check-solo", label: "Schätzboss", maxScore: SOLO_MAX, scoreLabel: "points" }]);
    const sql = readFileSync("supabase/migrations/20261129120000_price_check.sql", "utf8");
    expect(sql).toContain(`('price-check-solo', ${SOLO_MAX}, false)`);
  });

  it("has a clean item bank", () => {
    const ids = ITEMS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const i of ITEMS) {
      expect(i.price).toBeGreaterThan(0);
      expect(CAT_LABEL[i.cat]).toBeTruthy();
      expect(i.name.trim()).toBe(i.name);
    }
    expect(ITEMS.length).toBeGreaterThanOrEqual(SOLO_COUNT * 3);
  });

  it("reads typed guesses", () => {
    expect(parseGuess("499")).toBe(499);
    expect(parseGuess(" $1,599.99 ")).toBe(1599.99);
    expect(parseGuess("1.5k")).toBe(1500);
    expect(parseGuess("2 million")).toBe(2_000_000);
    expect(parseGuess("44b")).toBe(44_000_000_000);
    expect(parseGuess("44 Billion dollars")).toBe(44_000_000_000);
    expect(parseGuess(".78")).toBe(0.78);
    for (const bad of ["", "abc", "0", "-5", "5x", "1e5", "12..5"]) expect(parseGuess(bad)).toBeNull();
  });

  it("scores by ratio", () => {
    expect(guessPoints(500, 500)).toBe(1000);
    expect(guessPoints(1000, 500)).toBe(500);
    expect(guessPoints(250, 500)).toBe(500);
    expect(guessPoints(2000, 500)).toBe(0);
    expect(guessPoints(1, 500)).toBe(0);
    // the same miss counts the same, small or big
    expect(guessPoints(1.1, 1)).toBe(guessPoints(1.1e9, 1e9));
    expect(guessPoints(550, 500)).toBeGreaterThan(900);
  });

  it("formats prices", () => {
    expect(formatUsd(0.78)).toBe("$0.78");
    expect(formatUsd(499)).toBe("$499");
    expect(formatUsd(1599.99)).toBe("$1,599.99");
    expect(formatUsd(5_275_000)).toBe("$5,275,000");
    expect(formatShort(5_275_000)).toBe("$5.28 million");
    expect(formatShort(44e9)).toBe("$44 billion");
    expect(closeness(625, 500)).toBe("25% too high");
    expect(closeness(500, 500)).toBe("Spot on");
  });

  it("picks unseen items first, from the chosen categories", () => {
    const seen = new Set(ITEMS.filter((i) => i.cat === "gaming").slice(0, 5).map((i) => i.id));
    const picked = pickItems(ITEMS, 10, ["gaming"], seen, rng(1));
    expect(picked).toHaveLength(10);
    expect(picked.every((i) => i.cat === "gaming")).toBe(true);
    expect(picked.some((i) => seen.has(i.id))).toBe(false);
    expect(markSeen(["x"], ["y"], ["x", "y"])).toEqual(["y"]);
    expect(markSeen(["x"], ["y"], ["x", "y", "z"])).toEqual(["x", "y"]);
  });

  it("runs a versus game without leaking the price early", () => {
    const items = ITEMS.slice(0, 2);
    let g = vsStart(vsCreate(items, 30, [A, B]), 1000);
    expect(g.phase).toBe("guess");
    const pub = vsPublic(g, 1000);
    expect(JSON.stringify(pub)).not.toContain(String(items[0].price));
    expect(pub.reveal).toBeNull();

    g = vsGuess(g, A, { type: "guess", value: items[0].price }, 2000);
    g = vsGuess(g, A, { type: "guess", value: 1 }, 2100); // second guess ignored
    expect(g.guesses.a.value).toBe(items[0].price);
    expect(vsAllGuessed(g, ["a", "b"])).toBe(false);
    g = vsGuess(g, B, { type: "guess", value: items[0].price * 2 }, 3000);
    expect(vsAllGuessed(g, ["a", "b"])).toBe(true);
    // late or from a stranger: ignored
    expect(vsGuess(g, { id: "c", name: "C" }, { type: "guess", value: 5 }, 3000)).toBe(g);

    g = vsReveal(g);
    expect(g.scores.a).toBe(1000 + CLOSEST_BONUS);
    expect(g.scores.b).toBe(500);
    expect(vsPublic(g, 0).reveal?.closest).toEqual(["a"]);

    g = vsNext(g, 5000);
    expect(g).toMatchObject({ phase: "guess", index: 1, guesses: {} });
    expect(vsGuess(g, A, { type: "guess", value: 5 }, 5000 + 31_000)).toBe(g);
    g = vsNext(vsReveal(g), 40_000);
    expect(g.phase).toBe("ended");
  });

  it("shares the closest bonus on a tie", () => {
    expect(closestIds({ a: { value: 50, points: 0 }, b: { value: 200, points: 0 } }, 100).sort()).toEqual(["a", "b"]);
  });
});

describe("schätzboss photos", () => {
  it("belong to real items, exist in public/ and credit their source", () => {
    const ids = new Set(ITEMS.map((i) => i.id));
    for (const [id, img] of Object.entries(ITEM_IMAGES)) {
      expect(ids.has(id), id).toBe(true);
      expect(img.src).toBe(`/img/schaetzboss/${id}.webp`);
      expect(existsSync(`public${img.src}`), img.src).toBe(true);
      expect(img.credit.length).toBeGreaterThan(3);
      expect(img.page.startsWith("https://commons.wikimedia.org/wiki/File:")).toBe(true);
    }
  });
});
