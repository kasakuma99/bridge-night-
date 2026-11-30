/* Schätzboss Versus. The host's screen is streamed on Discord; players guess on their own device.
   Same room flow as Trivia night (../trivia/Versus.tsx): the host's browser keeps the prices until the reveal. */
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { ArrowRight, Check, Eye, Flag, RotateCcw, Settings2, Trophy } from "lucide-react";
import { useHostRoom, useJoinRoom } from "../room";
import { RoomBar, RoomLobby } from "../room/RoomLobby";
import type { Room } from "../room/types";
import { rankScores } from "../trivia/logic";
import { Podium, Timer, fmt, readSession, useArrivalCountdown, useCountdown, useShortcuts, writeSession } from "../trivia/ui";
import {
  CLOSEST_BONUS,
  closeness,
  formatUsd,
  parseGuess,
  vsAddPlayers,
  vsAllGuessed,
  vsCreate,
  vsEnd,
  vsGuess,
  vsNext,
  vsPublic,
  vsReveal,
  vsStart,
  type PriceItem,
  type VsAction,
  type VsGame,
  type VsState,
} from "./logic";
import { ItemCard, PriceReveal } from "./ui";

export const GAME_ID = "price-check";
/** The host's game (with the prices), kept across a refresh in this tab only. */
export const HOST_GAME_KEY = "bn-price-host";
/** Where the room engine keeps the code of the room this tab hosts (src/minigames/room/index.ts). */
const HOST_ROOM_KEY = `bn-room-host:${GAME_ID}`;
export const hostRoomSaved = () => readSession(HOST_ROOM_KEY) !== null;

function LiveTimer({ endsAt, seconds }: { endsAt: number; seconds: number }) {
  const left = useCountdown(endsAt);
  return <Timer leftMs={left} totalMs={seconds * 1000} />;
}

/* =====================================================================================
   HOST
   ===================================================================================== */

export function VersusHost({
  initial,
  title,
  summary,
  seconds,
  pick,
  onLeave,
  onPlay,
}: {
  initial: VsGame | null;
  title: string;
  summary: string;
  seconds: number;
  /** New items for a game (start and "Play again"). */
  pick: () => PriceItem[];
  onLeave: () => void;
  onPlay: () => void;
}) {
  const room = useHostRoom<VsState, VsAction>(GAME_ID, title);
  const [game, setGame] = useState<VsGame>(() => initial ?? vsCreate([], seconds));
  const [confirmEnd, setConfirmEnd] = useState(false);
  const roomRef = useRef(room);
  useEffect(() => {
    roomRef.current = room;
  });

  const others = useMemo(() => room.players.filter((p) => p.id !== room.me.id), [room.players, room.me.id]);
  const otherIds = useMemo(() => others.map((p) => p.id), [others]);

  useEffect(() => {
    setGame((g) => vsAddPlayers(g, others));
  }, [others]);

  useEffect(() => writeSession(HOST_GAME_KEY, JSON.stringify(game)), [game]);

  useEffect(
    () =>
      room.onAction((from, a) => {
        if (from.id === roomRef.current.me.id) return;
        const at = Date.now();
        setGame((g) => vsGuess(g, from, a, at));
      }),
    [room.onAction],
  );

  const whoKey = otherIds.join();
  useEffect(() => {
    const r = roomRef.current;
    if (r.status !== "closed" && r.status !== "error") r.setState(vsPublic(game, Date.now()));
  }, [game, room.status, whoKey]);

  useEffect(() => {
    roomRef.current.setPhase(game.phase === "lobby" ? "lobby" : game.phase === "ended" ? "ended" : "playing", title);
  }, [game.phase === "lobby", game.phase === "ended", title]);

  // Guessing ends when time runs out, or when everyone has guessed.
  useEffect(() => {
    if (game.phase !== "guess") return;
    const idx = game.index;
    const t = window.setTimeout(() => setGame((g) => (g.phase === "guess" && g.index === idx ? vsReveal(g) : g)), Math.max(0, game.endsAt - Date.now()));
    return () => window.clearTimeout(t);
  }, [game.phase, game.index, game.endsAt]);
  useEffect(() => {
    if (vsAllGuessed(game, otherIds)) setGame(vsReveal);
  }, [game, otherIds]);

  useEffect(() => {
    if (!confirmEnd) return;
    const t = window.setTimeout(() => setConfirmEnd(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmEnd]);

  const reveal = () => setGame(vsReveal);
  const next = () => setGame((g) => vsNext(g, Date.now()));
  const end = () => (confirmEnd ? setGame(vsEnd) : setConfirmEnd(true));
  const start = () => {
    setGame(vsStart(vsCreate(pick(), seconds, others), Date.now()));
    onPlay();
  };
  const leave = () => {
    writeSession(HOST_GAME_KEY, null);
    room.leave();
    onLeave();
  };
  const click = (fn: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
    if (e.detail > 0) e.currentTarget.blur();
    fn();
  };

  const state = useMemo(() => vsPublic(game, 0), [game]);
  const rowIds = useMemo(() => Object.keys(game.names), [game.names]);

  useShortcuts((e) => {
    if (game.phase === "guess" && (e.key === " " || e.code === "Space")) {
      reveal();
      return true;
    }
    if (game.phase === "reveal" && (e.key === "Enter" || e.key === "ArrowRight")) {
      next();
      return true;
    }
    return false;
  });

  if (game.phase === "lobby") {
    return (
      <div className="arc-stage">
        <RoomLobby
          room={room}
          gameId={GAME_ID}
          title={title}
          canStart={others.length > 0 && room.status === "open"}
          onStart={start}
          onLeave={leave}
          startHint="Share the invite link in Discord. You can start once someone has joined."
        >
          <p className="arc-tv-lobbyline">{summary}</p>
          <p className="arc-tv-hint">You run the screen and don't see the price before the reveal. Everyone else guesses on their own phone or PC.</p>
        </RoomLobby>
      </div>
    );
  }

  if (game.phase === "ended") {
    const rows = rankScores(state.scores, state.names);
    return (
      <div className="arc-stage arc-tv-end">
        <RoomBar room={room} onLeave={leave} />
        <p className="arc-kicker">Final scores</p>
        {rows.length > 0 ? <Podium rows={rows} /> : <p className="arc-tv-sub">Nobody scored this time.</p>}
        <div className="arc-hostbar inline">
          <button type="button" onClick={leave}>
            <Settings2 /> Close room
          </button>
          <button type="button" className="pri" onClick={start}>
            <RotateCcw /> Play again
          </button>
        </div>
      </div>
    );
  }

  const item = game.items[game.index];
  if (!item || !state.item) return null;
  const revealed = game.phase === "reveal";
  const closest = state.reveal?.closest ?? [];
  const rows = revealed ? rankScores(state.scores, state.names) : rowIds.map((id) => ({ id, name: game.names[id], score: state.scores[id] ?? 0, rank: 0 }));
  const last = game.index + 1 >= game.items.length;

  return (
    <div className="arc-stage arc-tv-host">
      <RoomBar room={room} onLeave={leave} />
      <div className="arc-tv-hostgrid">
        <section className="arc-tv-main" aria-label="Item">
          <ItemCard item={state.item} index={game.index} total={game.items.length} />
          {revealed ? <Timer leftMs={0} totalMs={game.seconds * 1000} /> : <LiveTimer endsAt={game.endsAt} seconds={game.seconds} />}
          {!revealed && <p className="arc-tv-open">Guess the price on your device</p>}
          {revealed && (
            <div className="arc-tv-reveal arc-reveal" key={game.index} aria-live="polite">
              <PriceReveal price={item.price} />
              {item.fact && <p className="arc-tv-fact">{item.fact}</p>}
            </div>
          )}
        </section>

        <aside className="arc-tv-side" aria-label={revealed ? "Guesses and scores" : "Who has guessed"}>
          <p className="arc-tv-sidehead">
            {revealed ? (
              "Scores"
            ) : (
              <>
                Guessed <b className="num">{state.answered.filter((id) => otherIds.includes(id)).length}</b> / <span className="num">{otherIds.length}</span>
              </>
            )}
          </p>
          <ol className="arc-tv-board">
            {rows.map((r) => {
              const g = game.guesses[r.id];
              const away = !otherIds.includes(r.id);
              return (
                <li key={r.id} className={(revealed ? (closest.includes(r.id) ? "is-got" : g ? "" : "is-none") : g ? "is-in" : "") + (away ? " is-away" : "")}>
                  <span className="arc-tv-pname">{r.name}</span>
                  {revealed ? (
                    <>
                      {g && g.points > 0 && <span className="arc-tv-delta num">+{fmt(g.points)}</span>}
                      <span className="arc-tv-score num">{fmt(r.score)}</span>
                      <span className="arc-tv-given">
                        {g ? (
                          <>
                            {closest.includes(r.id) && <Trophy aria-label="Closest" />}
                            <span>
                              {formatUsd(g.value)} <small>({closeness(g.value, item.price)})</small>
                            </span>
                          </>
                        ) : (
                          <span className="arc-tv-noans">No guess</span>
                        )}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="arc-tv-score num">{fmt(r.score)}</span>
                      <span className="arc-tv-tick" aria-label={g ? "Guessed" : "Thinking"}>
                        {g ? <Check /> : "…"}
                      </span>
                    </>
                  )}
                </li>
              );
            })}
          </ol>
          {rows.length === 0 && <p className="arc-tv-hint">Nobody in the room yet.</p>}
          {revealed && closest.length > 0 && <p className="arc-tv-tip">Closest guess: +{CLOSEST_BONUS} bonus.</p>}
        </aside>
      </div>

      <nav className="arc-hostbar" aria-label="Host controls">
        {!revealed && (
          <button type="button" onClick={click(reveal)} title="Reveal now (Space)">
            <Eye /> Reveal <kbd>Space</kbd>
          </button>
        )}
        {revealed && (
          <button type="button" className="pri" onClick={click(next)} title="Next (Enter or Right arrow)">
            {last ? "Finish" : "Next"} <ArrowRight /> <kbd>Enter</kbd>
          </button>
        )}
        <button type="button" className={confirmEnd ? "is-danger" : ""} onClick={click(end)}>
          <Flag /> {confirmEnd ? "Sure? End now" : "End"}
        </button>
      </nav>
    </div>
  );
}

/* =====================================================================================
   PLAYER
   ===================================================================================== */

export function VersusPlayer({ code, onLeave }: { code: string; onLeave: () => void }) {
  const room = useJoinRoom<VsState, VsAction>(code);
  if (!room) {
    return (
      <div className="arc-stage">
        <p className="arc-big sm">Joining room {code}…</p>
        <button type="button" className="btn ghost" onClick={onLeave}>
          Back
        </button>
      </div>
    );
  }
  return <PlayerScreen room={room} onLeave={onLeave} />;
}

/** A guess the host hasn't confirmed after this long counts as lost: the pad opens again. */
const PENDING_MS = 4000;

function PlayerScreen({ room, onLeave }: { room: Room<VsState, VsAction>; onLeave: () => void }) {
  const s = room.state;
  const [mine, setMine] = useState<{ index: number; value: number } | null>(null);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const leave = () => {
    room.leave();
    onLeave();
  };

  const qKey = s && s.phase === "guess" ? s.index : -1;
  useEffect(() => {
    setText("");
    setNote("");
  }, [qKey]);

  const reconnecting = room.status === "reconnecting";
  const down = room.status === "closed" || room.status === "error";
  const confirmed = !!s && s.phase === "guess" && s.answered.includes(room.me.id);
  const myGuess = mine && s && mine.index === s.index ? mine.value : null;
  const pending = myGuess !== null && !confirmed && s?.phase === "guess";
  const locked = confirmed || pending;
  const left = useArrivalCountdown(s?.phase === "guess" ? s.msLeft : 0, s);
  const canGuess = !!s && s.phase === "guess" && !locked && left > 0 && !reconnecting && !down;

  useEffect(() => {
    if (!pending) return;
    const lost = () => {
      setMine(null);
      setNote("Your guess didn't reach the host. Send it again.");
    };
    if (reconnecting) {
      lost();
      return;
    }
    const t = window.setTimeout(lost, PENDING_MS);
    return () => window.clearTimeout(t);
  }, [pending, reconnecting]);

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!s || !canGuess) return;
    const value = parseGuess(text);
    if (value === null) {
      setNote("That isn't a price. Try 499, 1.5k or 2 million.");
      return;
    }
    if (room.send({ type: "guess", value }) === false) {
      setNote("Couldn't send your guess. Try again.");
      return;
    }
    setNote("");
    setMine({ index: s.index, value });
  };

  if (!s || s.phase === "lobby") {
    return (
      <div className="arc-stage">
        <RoomLobby room={room} gameId={GAME_ID} title={room.host ? `${room.host.name}'s Schätzboss` : "Schätzboss"} canStart={false} onLeave={leave}>
          {s && (
            <p className="arc-tv-lobbyline">
              {s.total} items · {s.seconds} s each
            </p>
          )}
        </RoomLobby>
      </div>
    );
  }

  const rows = rankScores(s.scores, s.names);
  const me = rows.find((r) => r.id === room.me.id);

  if (s.phase === "ended") {
    return (
      <div className="arc-stage arc-tv-end">
        <RoomBar room={room} onLeave={leave} />
        <p className="arc-kicker">Final scores</p>
        {me && (
          <p className="arc-tv-sub">
            You finished <b>#{me.rank}</b> with <b className="num">{fmt(me.score)}</b> points.
          </p>
        )}
        <Podium rows={rows} meId={room.me.id} />
        {down && (
          <button type="button" className="btn pri" onClick={leave}>
            Back to Arcade
          </button>
        )}
      </div>
    );
  }

  if (!s.item) return null;
  const result = s.reveal?.guesses[room.me.id];
  const wasClosest = !!s.reveal?.closest.includes(room.me.id);

  return (
    <div className="arc-stage arc-tv-pad">
      <RoomBar room={room} onLeave={leave} />
      {down && (
        <p className="arc-tv-down" role="alert">
          {room.error ?? "The room closed."}{" "}
          <button type="button" className="btn sm" onClick={leave}>
            Leave
          </button>
        </p>
      )}
      <ItemCard item={s.item} index={s.index} total={s.total} />
      <Timer leftMs={s.phase === "guess" ? left : 0} totalMs={s.seconds * 1000} />

      {s.phase === "guess" && !locked && (
        <form className="arc-guess" onSubmit={send}>
          <input
            className="arc-input"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setNote("");
            }}
            placeholder="$ your guess"
            aria-label="Your price guess in US dollars"
            inputMode="decimal"
            maxLength={24}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            disabled={left === 0 || down}
          />
          <button type="submit" className="btn pri" disabled={!canGuess || !text.trim()}>
            Send
          </button>
        </form>
      )}

      {s.phase === "guess" && (
        <p className="arc-tv-status" role="status">
          {confirmed ? (
            <>
              Locked in{myGuess ? <>: <b>{formatUsd(myGuess)}</b></> : ""}. Waiting for the others ({s.answered.length}).
            </>
          ) : pending ? (
            "Sending…"
          ) : reconnecting ? (
            "Host reconnecting… you can guess again when they're back."
          ) : left === 0 ? (
            "Time's up."
          ) : note ? (
            <span className="arc-tv-warn">{note}</span>
          ) : (
            "Type 499, $1,599.99, 2.5k or 3 million. Closest guess gets a bonus."
          )}
        </p>
      )}

      {s.reveal && (
        <div className="arc-tv-reveal arc-reveal" key={s.index} aria-live="polite">
          <PriceReveal price={s.reveal.price} />
          <p className={"arc-verdict " + (result && (wasClosest || result.points >= 500) ? "ok" : "bad")}>
            {result ? `+${fmt(result.points)}${wasClosest ? " · closest!" : ""}` : "No guess"}
          </p>
          {result && (
            <p className="arc-tv-sub">
              You said {formatUsd(result.value)}: {closeness(result.value, s.reveal.price)}
            </p>
          )}
          {s.reveal.fact && <p className="arc-tv-fact">{s.reveal.fact}</p>}
          {me && (
            <p className="arc-tv-status">
              You: <b className="num">{fmt(me.score)}</b> points, #{me.rank} of {rows.length}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
