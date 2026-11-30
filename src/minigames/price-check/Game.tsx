/* Schätzboss: setup screen and the solo round. Versus is in ./Versus.tsx, the rules in ./logic.ts, the items in ./items.ts.
   Shared pieces (timer, podium, storage, shortcuts) and most of the look come from Trivia night (../trivia). */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, Flag, RotateCcw, Settings2 } from "lucide-react";
import type { MinigameProps } from "../types";
import { Timer, fmt, newSeed, readLocal, readSession, useCountdown, useShortcuts, writeLocal, writeSession } from "../trivia/ui";
import { ITEMS } from "./items";
import {
  CAT_LABEL,
  ITEM_MAX,
  SOLO_COUNT,
  SOLO_SECONDS,
  closeness,
  formatUsd,
  guessPoints,
  markSeen,
  parseGuess,
  parseSavedGame,
  parseSeen,
  pickItems,
  rng,
  type PriceCat,
  type PriceItem,
  type VsGame,
} from "./logic";
import { ItemCard, PriceReveal } from "./ui";
import { HOST_GAME_KEY, VersusHost, VersusPlayer, hostRoomSaved } from "./Versus";
import "../trivia/trivia.css";
import "./price-check.css";

export const BOARD = "price-check-solo";
const SEEN_KEY = "bn-price-seen";
const SETUP_KEY = "bn-price-setup";
const CATS = Object.keys(CAT_LABEL) as PriceCat[];

interface Setup {
  mode: "solo" | "versus";
  cats: PriceCat[];
  count: number;
  seconds: number;
}

function loadSetup(): Setup {
  const d: Setup = { mode: "solo", cats: [...CATS], count: 10, seconds: 30 };
  try {
    const v = JSON.parse(readLocal(SETUP_KEY) ?? "null") as Partial<Setup> | null;
    if (!v) return d;
    return {
      mode: v.mode === "versus" ? "versus" : "solo",
      cats: Array.isArray(v.cats) ? CATS.filter((c) => v.cats!.includes(c)) : d.cats,
      count: [10, 15, 20].includes(v.count as number) ? (v.count as number) : d.count,
      seconds: [20, 30, 45].includes(v.seconds as number) ? (v.seconds as number) : d.seconds,
    };
  } catch {
    return d;
  }
}

type View = { k: "setup" } | { k: "solo"; items: PriceItem[]; round: number } | { k: "host"; setup: Setup; initial: VsGame | null } | { k: "join"; code: string };

function firstView(joinCode: string | null): View {
  if (joinCode) return { k: "join", code: joinCode };
  const saved = hostRoomSaved() ? parseSavedGame(readSession(HOST_GAME_KEY)) : null;
  if (saved) return { k: "host", setup: { ...loadSetup(), mode: "versus", count: saved.items.length, seconds: saved.seconds }, initial: saved };
  writeSession(HOST_GAME_KEY, null);
  return { k: "setup" };
}

export default function PriceCheck({ onScore, onExit, onPlay, joinCode }: MinigameProps) {
  const [setup, setSetup] = useState(loadSetup);
  const [view, setView] = useState<View>(() => firstView(joinCode));

  const onPlayRef = useRef(onPlay);
  useEffect(() => {
    onPlayRef.current = onPlay;
  });
  const playKey = view.k === "solo" ? `solo-${view.round}` : view.k === "host" || view.k === "join" ? view.k : "";
  useEffect(() => {
    if (playKey) onPlayRef.current?.();
  }, [playKey]);
  useEffect(() => writeLocal(SETUP_KEY, JSON.stringify(setup)), [setup]);

  const [lastJoin, setLastJoin] = useState(joinCode);
  if (joinCode !== lastJoin) {
    setLastJoin(joinCode);
    if (joinCode) setView({ k: "join", code: joinCode });
  }

  /** Items for a round, not seen on this device first, and remembers them. */
  const pick = useCallback((s: Setup, count: number) => {
    const seen = parseSeen(readLocal(SEEN_KEY));
    const picked = pickItems(ITEMS, count, s.cats, new Set(seen), rng(newSeed()));
    const poolIds = ITEMS.filter((i) => s.cats.includes(i.cat)).map((i) => i.id);
    writeLocal(SEEN_KEY, JSON.stringify(markSeen(seen, picked.map((i) => i.id), poolIds)));
    return picked;
  }, []);

  const round = useRef(0);
  const startSolo = (s: Setup) => {
    round.current += 1;
    setView({ k: "solo", items: pick(s, SOLO_COUNT), round: round.current });
  };
  const start = (s: Setup) => {
    setSetup(s);
    if (s.mode === "solo") startSolo(s);
    else setView({ k: "host", setup: s, initial: null });
  };
  const toSetup = () => setView({ k: "setup" });
  const saveScore = useCallback((total: number) => onScore(BOARD, total), [onScore]);

  return <div className="arc-tv arc-pc">{screen()}</div>;

  function screen() {
    switch (view.k) {
      case "solo":
        return <Solo key={view.round} items={view.items} onScore={saveScore} onAgain={() => startSolo(setup)} onSetup={toSetup} />;
      case "host":
        return (
          <VersusHost
            initial={view.initial}
            title={roomTitle(view.setup.cats)}
            summary={`${view.setup.count} items · ${view.setup.seconds} s each`}
            seconds={view.setup.seconds}
            pick={() => pick(view.setup, view.setup.count)}
            onLeave={toSetup}
            onPlay={() => onPlayRef.current?.()}
          />
        );
      case "join":
        return <VersusPlayer code={view.code} onLeave={onExit} />;
      default:
        return <SetupScreen setup={setup} onStart={start} onExit={onExit} />;
    }
  }
}

function roomTitle(cats: readonly PriceCat[]): string {
  if (cats.length === CATS.length) return "Schätzboss · Everything";
  if (cats.length <= 2) return "Schätzboss · " + cats.map((c) => CAT_LABEL[c]).join(", ");
  return `Schätzboss · ${cats.length} categories`;
}

/* ---------- setup ---------- */

function Seg({ label, value, options, onChange }: { label: string; value: number; options: [number, string][]; onChange: (v: number) => void }) {
  return (
    <div className="arc-tv-field" role="group" aria-label={label}>
      <span className="arc-tv-label">{label}</span>
      <div className="arc-tv-seg">
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function SetupScreen({ setup: initial, onStart, onExit }: { setup: Setup; onStart: (s: Setup) => void; onExit: () => void }) {
  const [s, setS] = useState(initial);
  const set = <K extends keyof Setup>(k: K, v: Setup[K]) => setS((x) => ({ ...x, [k]: v }));
  const counts = useMemo(() => Object.fromEntries(CATS.map((c) => [c, ITEMS.filter((i) => i.cat === c).length])) as Record<PriceCat, number>, []);
  const pool = ITEMS.filter((i) => s.cats.includes(i.cat)).length;
  const need = s.mode === "solo" ? SOLO_COUNT : 1;
  const allOn = s.cats.length === CATS.length;
  const toggle = (c: PriceCat) => set("cats", s.cats.includes(c) ? s.cats.filter((x) => x !== c) : CATS.filter((x) => x === c || s.cats.includes(x)));

  return (
    <div className="arc-tv-setup">
      <header className="arc-tv-head">
        <div>
          <h2 className="arc-tv-title">Schätzboss</h2>
          <p className="arc-tv-sub">
            {s.mode === "solo"
              ? `${SOLO_COUNT} items, ${SOLO_SECONDS} seconds each. Guess the price in US dollars: the closer, the more points (up to ${fmt(ITEM_MAX)} each).`
              : "Open a room and stream your screen on Discord. Friends guess on their own device; the closest guess gets a bonus."}
          </p>
        </div>
      </header>

      <div className="arc-tv-modes" role="group" aria-label="Mode">
        {(
          [
            ["solo", "Solo", "Play alone for the leaderboard"],
            ["versus", "Versus", "A live room with friends"],
          ] as const
        ).map(([m, name, text]) => (
          <button key={m} type="button" className="arc-tv-mode" aria-pressed={s.mode === m} onClick={() => set("mode", m)}>
            <b>{name}</b>
            <span>{text}</span>
          </button>
        ))}
      </div>

      <section className="arc-tv-card" aria-labelledby="pc-cats-h">
        <div className="arc-tv-cardhead">
          <span className="arc-tv-label" id="pc-cats-h">
            Categories <span className="num">({s.cats.length} of {CATS.length})</span>
          </span>
          <button type="button" className="arc-tv-link" onClick={() => set("cats", allOn ? [] : [...CATS])}>
            {allOn ? "Clear" : "Pick all"}
          </button>
        </div>
        <div className="arc-tv-chips arc-tv-cats">
          {CATS.map((c) => (
            <button key={c} type="button" aria-pressed={s.cats.includes(c)} onClick={() => toggle(c)}>
              {s.cats.includes(c) && <Check aria-hidden />}
              {CAT_LABEL[c]}
              <span className="arc-tv-n num" aria-label={`${counts[c]} items`}>
                {counts[c]}
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="arc-tv-card arc-tv-opts" aria-label="Options">
        {s.mode === "versus" ? (
          <>
            <Seg label="Items" value={s.count} onChange={(v) => set("count", v)} options={[[10, "10"], [15, "15"], [20, "20"]]} />
            <Seg label="Guess time" value={s.seconds} onChange={(v) => set("seconds", v)} options={[[20, "20 s"], [30, "30 s"], [45, "45 s"]]} />
          </>
        ) : (
          <p className="arc-tv-hint arc-tv-fixed">
            Solo is always {SOLO_COUNT} items with {SOLO_SECONDS} s each, so the leaderboard is fair.
          </p>
        )}
        <p className="arc-tv-hint">You can type 1599, $1,599.99, 2.5k, 3m or 44 billion. Prices are in US dollars from that time, not adjusted for inflation.</p>
      </section>

      <p className="arc-tv-match" aria-live="polite">
        {s.cats.length === 0 ? (
          "Pick at least one category."
        ) : (
          <>
            <b className="num">{pool}</b> items match.
            {pool < need && <> Solo needs at least {SOLO_COUNT}: pick more categories.</>}
            {s.mode === "versus" && pool < s.count && pool >= need && <> This game will have {pool}.</>}
          </>
        )}
      </p>

      <div className="arc-tv-actions">
        <button type="button" className="btn ghost" onClick={onExit}>
          <ArrowLeft /> Back to Arcade
        </button>
        <button type="button" className="btn pri" disabled={pool < need} onClick={() => onStart(s)}>
          {s.mode === "solo" ? "Start solo" : `Open a room (${Math.min(s.count, pool)} items)`}
        </button>
      </div>
    </div>
  );
}

/* ---------- solo ---------- */

interface SoloResult {
  id: string;
  /** 0 = no guess (time ran out or skipped). */
  guess: number;
  points: number;
}

const TOTAL_MS = SOLO_SECONDS * 1000;

function Solo({ items, onScore, onAgain, onSetup }: { items: PriceItem[]; onScore: (total: number) => void; onAgain: () => void; onSetup: () => void }) {
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<SoloResult[]>([]);
  const [endsAt, setEndsAt] = useState(() => Date.now() + TOTAL_MS);
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const finished = index >= items.length;
  const item = items[Math.min(index, items.length - 1)];
  const result = results[index] as SoloResult | undefined;
  const revealed = !!result;
  const left = useCountdown(revealed || finished ? 0 : endsAt);
  const input = useRef<HTMLInputElement>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);

  const answer = (guess: number) => {
    if (revealed || finished) return;
    const inTime = Date.now() <= endsAt;
    const g = inTime ? guess : 0;
    setResults((r) => (r.length === index ? [...r, { id: item.id, guess: g, points: g ? guessPoints(g, item.price) : 0 }] : r));
  };

  // Time is up: no points for this one.
  useEffect(() => {
    if (revealed || finished || left > 0 || Date.now() < endsAt) return;
    setResults((r) => (r.length === index ? [...r, { id: item.id, guess: 0, points: 0 }] : r));
  }, [left, revealed, finished, endsAt, index, item.id]);

  const next = () => {
    if (!revealed) return;
    setIndex((i) => i + 1);
    setText("");
    setBad(false);
    setEndsAt(Date.now() + TOTAL_MS);
  };

  useEffect(() => {
    if (finished) return;
    if (revealed) nextBtn.current?.focus({ preventScroll: true });
    else input.current?.focus({ preventScroll: true });
  }, [revealed, finished, index]);

  const total = results.reduce((s, r) => s + r.points, 0);
  const saved = useRef(false);
  useEffect(() => {
    if (!finished || saved.current) return;
    saved.current = true;
    onScore(total);
  }, [finished, total, onScore]);

  useEffect(() => {
    if (!confirmQuit) return;
    const t = window.setTimeout(() => setConfirmQuit(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmQuit]);

  useShortcuts((e) => {
    if (finished || !revealed) return false;
    if (e.key === "Enter" || e.key === "ArrowRight") {
      next();
      return true;
    }
    return false;
  });

  if (finished) return <Summary items={items} results={results} total={total} onAgain={onAgain} onSetup={onSetup} />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const g = parseGuess(text);
    if (g === null) {
      setBad(true);
      return;
    }
    answer(g);
  };

  return (
    <div className="arc-stage arc-tv-solo arc-pc-solo">
      <ItemCard item={item} index={index} total={items.length} />
      <Timer leftMs={revealed ? 0 : left} totalMs={TOTAL_MS} />

      {!revealed ? (
        <form className="arc-guess" onSubmit={submit}>
          <input
            ref={input}
            className={"arc-input" + (bad ? " bad" : "")}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setBad(false);
            }}
            placeholder="$ your guess"
            aria-label="Your price guess in US dollars"
            aria-invalid={bad || undefined}
            inputMode="decimal"
            maxLength={24}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="btn pri" disabled={!text.trim()}>
            Guess
          </button>
        </form>
      ) : (
        result && (
          <div className="arc-tv-reveal arc-reveal" aria-live="polite" key={index}>
            <PriceReveal price={item.price} />
            <p className={"arc-verdict " + (result.points >= 500 ? "ok" : "bad")}>
              {result.guess ? `+${fmt(result.points)}` : "Time's up"}
            </p>
            {result.guess > 0 && (
              <p className="arc-tv-sub">
                You said {formatUsd(result.guess)}: {closeness(result.guess, item.price)}
              </p>
            )}
            {item.fact && <p className="arc-tv-fact">{item.fact}</p>}
          </div>
        )
      )}
      {bad && !revealed && (
        <p className="arc-tv-warn" role="alert">
          That isn't a price. Try 499, 1.5k or 2 million.
        </p>
      )}

      <div className="arc-hostbar inline arc-tv-solobar">
        <span className="arc-tv-running num" aria-label={`Score ${total}`}>
          {fmt(total)} <small>points</small>
        </span>
        {!revealed && (
          <button type="button" className="btn ghost sm" onClick={() => setResults((r) => (r.length === index ? [...r, { id: item.id, guess: 0, points: 0 }] : r))}>
            Skip
          </button>
        )}
        {revealed && (
          <button ref={nextBtn} type="button" className="btn pri" onClick={next}>
            {index + 1 >= items.length ? "See score" : "Next"} <ArrowRight />
          </button>
        )}
        <button type="button" className={"btn sm " + (confirmQuit ? "red" : "ghost")} onClick={() => (confirmQuit ? onSetup() : setConfirmQuit(true))}>
          <Flag /> {confirmQuit ? "Quit? No score" : "Quit"}
        </button>
      </div>
    </div>
  );
}

function Summary({ items, results, total, onAgain, onSetup }: { items: PriceItem[]; results: SoloResult[]; total: number; onAgain: () => void; onSetup: () => void }) {
  return (
    <div className="arc-stage arc-tv-summary">
      <p className="arc-kicker">Round over</p>
      <p className="arc-score">
        {fmt(total)}
        <small>points</small>
      </p>
      <p className="arc-tv-sub">out of {fmt(items.length * ITEM_MAX)}</p>
      <ol className="arc-tv-recap">
        {items.map((it, i) => {
          const r = results[i];
          return (
            <li key={it.id} className={r && r.points >= 500 ? "is-right" : "is-wrong"}>
              <span className="arc-tv-mark" aria-hidden>
                {it.emoji}
              </span>
              <span className="arc-tv-recap-q">
                {it.name}
                <small>
                  {formatUsd(it.price)}
                  {r?.guess ? ` · you said ${formatUsd(r.guess)}` : " · no guess"}
                </small>
              </span>
              <b className="num">{r?.points ? `+${fmt(r.points)}` : "0"}</b>
            </li>
          );
        })}
      </ol>
      <div className="arc-tv-actions">
        <button type="button" className="btn ghost" onClick={onSetup}>
          <Settings2 /> Change settings
        </button>
        <button type="button" className="btn pri" onClick={onAgain}>
          <RotateCcw /> Play again
        </button>
      </div>
    </div>
  );
}
