/* Speedington City Versus: everyone in the room races at the same time, each on their own device (the host too).
   The other cars are shown a moment late and smoothed (./Race.tsx), and you bump into them where you see them:
   each player pushes only their own car and takes half the bump (collide() in ./logic.ts). Finished cars are see-through.
   Players send their position about four times a second and their time at the line; the host collects them and sends
   the room state (positions, finish times) to everyone. The host's browser decides when the race is over. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Flag, RotateCcw, Settings2, Trophy } from "lucide-react";
import { useHostRoom, useJoinRoom } from "../room";
import { RoomBar, RoomLobby } from "../room/RoomLobby";
import type { Room, RoomPlayer } from "../room/types";
import { readSession } from "../trivia/ui";
import {
  CAR_COLORS,
  FINISH_WAIT_MS,
  formatTime,
  isPub,
  minRaceMs,
  parseState,
  pubOf,
  standings,
  vsAddPlayers,
  vsAllFinished,
  vsCreate,
  vsEnd,
  vsFinish,
  vsPublic,
  vsStart,
  vsToLobby,
  type CarPub,
  type VsAction,
  type VsGame,
  type VsState,
} from "./logic";
import { LapPicker, TrackPicker, type Setup } from "./pickers";
import { Race, pushRemote, type Remotes } from "./Race";
import { TRACK_DEFS, getTrack } from "./tracks";
import { isHsState, type HsAction, type HsState } from "./hotseatLogic";
import { HotSeatPlayer } from "./HotSeat";

export const GAME_ID = "rally";
/** Where the room engine keeps the code of the room this tab hosts (src/minigames/room/index.ts). */
const HOST_ROOM_KEY = `bn-room-host:${GAME_ID}`;
export const hostRoomSaved = () => readSession(HOST_ROOM_KEY) !== null;

const trackName = (id: string) => TRACK_DEFS.find((d) => d.id === id)?.name ?? "Track";
const colorOf = (racers: readonly string[], id: string) => CAR_COLORS[Math.max(0, racers.indexOf(id)) % CAR_COLORS.length];

/* =====================================================================================
   HOST
   ===================================================================================== */

export function VersusHost({ setup, onSetup, onLeave, onPlay }: { setup: Setup; onSetup: (s: Setup) => void; onLeave: () => void; onPlay: () => void }) {
  const title = `Speedington City · ${trackName(setup.track)}`;
  const room = useHostRoom<VsState, VsAction>(GAME_ID, title);
  const [game, setGame] = useState<VsGame>(() => vsCreate(setup.track, setup.laps));
  const gameRef = useRef(game);
  gameRef.current = game;
  const roomRef = useRef(room);
  roomRef.current = room;
  /** Newest position of every racer (the host's own too), sent with the state. */
  const cars = useRef<Record<string, CarPub>>({});
  /** The others, for drawing. */
  const remotes = useRef<Remotes>(new Map());

  const hereIds = useMemo(() => room.players.map((p) => p.id), [room.players]);
  useEffect(() => setGame((g) => vsAddPlayers(g, room.players)), [room.players]);

  // lobby settings follow the setup
  useEffect(() => setGame((g) => (g.phase === "lobby" ? { ...g, track: setup.track, laps: setup.laps } : g)), [setup.track, setup.laps]);

  useEffect(
    () =>
      room.onAction((from: RoomPlayer, a: VsAction) => {
        const g = gameRef.current;
        if (from.id === roomRef.current.me.id || !a || typeof a !== "object" || a.r !== g.race || g.phase !== "race" || !g.racers.includes(from.id)) return;
        if (a.t === "pos" && isPub(a.p)) {
          cars.current[from.id] = a.p;
          pushRemote(remotes.current, from.id, g.names[from.id] ?? from.name, colorOf(g.racers, from.id), a.p);
        } else if (a.t === "fin") setGame((x) => vsFinish(x, from.id, a, Date.now(), minRaceMs(getTrack(x.track), x.laps)));
      }),
    [room.onAction],
  );

  // the state: on every change, and the positions five times a second during a race
  const send = () => {
    const r = roomRef.current;
    if (r.status !== "closed" && r.status !== "error") r.setState(vsPublic(gameRef.current, cars.current, Date.now()));
  };
  useEffect(send, [game, room.status, hereIds.join()]);
  useEffect(() => {
    if (game.phase !== "race") return;
    const t = window.setInterval(send, 200);
    return () => window.clearInterval(t);
  }, [game.phase, game.race]);

  useEffect(() => {
    roomRef.current.setPhase(game.phase === "lobby" ? "lobby" : game.phase === "results" ? "ended" : "playing", `Speedington City · ${trackName(game.track)}`);
  }, [game.phase, game.track]);

  // the race ends when everyone still here is home, or FINISH_WAIT_MS after the first one
  useEffect(() => {
    if (vsAllFinished(game, hereIds)) setGame(vsEnd);
  }, [game, hereIds]);
  useEffect(() => {
    if (game.phase !== "race" || !game.endsAt) return;
    const t = window.setTimeout(() => setGame((g) => (g.race === game.race ? vsEnd(g) : g)), Math.max(0, game.endsAt - Date.now()));
    return () => window.clearTimeout(t);
  }, [game.phase, game.race, game.endsAt]);
  // and if everyone else left mid-race and the host is done
  useEffect(() => {
    if (game.phase === "race" && !game.racers.some((id) => hereIds.includes(id))) setGame(vsEnd);
  }, [game.phase, game.racers, hereIds]);

  const others = room.players.filter((p) => p.id !== room.me.id);
  const start = () => {
    cars.current = {};
    remotes.current = new Map();
    setGame((g) => vsStart(vsAddPlayers(g, room.players), [room.me.id, ...others.map((p) => p.id)]));
    onPlay();
  };
  const leave = () => {
    room.leave();
    onLeave();
  };
  const toLobby = () => setGame(vsToLobby);

  if (game.phase === "lobby")
    return (
      <div className="arc-stage arc-rl-card">
        <RoomLobby
          room={room}
          gameId={GAME_ID}
          title={`Speedington City · ${trackName(game.track)}`}
          canStart={others.length > 0 && room.status === "open"}
          onStart={start}
          onLeave={leave}
          startHint="Share the invite link in Discord. You can start once someone has joined."
        >
          <TrackPicker value={setup.track} onPick={(track) => onSetup({ ...setup, track })} />
          <LapPicker value={setup.laps} onPick={(laps) => onSetup({ ...setup, laps })} />
          <p className="arc-rl-note">You race too. Everyone drives on their own screen; the others show up as cars with their name, and you can bump into them.</p>
        </RoomLobby>
      </div>
    );

  const s = vsPublic(game, cars.current, Date.now());
  if (game.phase === "results")
    return (
      <div className="arc-stage arc-rl-card">
        <RoomBar room={room} onLeave={leave} />
        <Results s={s} meId={room.me.id} />
        <div className="arc-hostbar inline">
          <button type="button" onClick={leave}>
            <Settings2 /> Close room
          </button>
          <button type="button" onClick={toLobby}>
            <Flag /> Change track
          </button>
          <button type="button" className="pri" onClick={start} disabled={others.length === 0}>
            <RotateCcw /> Race again
          </button>
        </div>
      </div>
    );

  const meIn = game.racers.includes(room.me.id);
  return (
    <div className="arc-stage arc-rl">
      <RoomBar room={room} onLeave={leave} />
      {meIn ? (
        <Race
          key={game.race}
          trackId={game.track}
          laps={game.laps}
          slot={game.racers.indexOf(room.me.id)}
          remotes={remotes}
          pausable={false}
          onProgress={(c) => (cars.current[room.me.id] = pubOf(c))}
          onFinish={(c) => {
            cars.current[room.me.id] = pubOf(c);
            setGame((g) => vsFinish(g, room.me.id, { r: g.race, ms: c.finished ?? 0 }, Date.now(), minRaceMs(getTrack(g.track), g.laps)));
          }}
          onQuit={leave}
          after={<Waiting s={s} meId={room.me.id} onEnd={() => setGame(vsEnd)} />}
        />
      ) : (
        <Results s={s} meId={room.me.id} live />
      )}
    </div>
  );
}

/* =====================================================================================
   PLAYER
   ===================================================================================== */

/** Joining by link: a Versus room or a Hot Seat room (the state the host sends says which). */
export function VersusPlayer({ code, onLeave }: { code: string; onLeave: () => void }) {
  const room = useJoinRoom<unknown, unknown>(code);
  if (!room)
    return (
      <div className="arc-stage arc-rl-card">
        <p className="arc-rl-title">Joining room {code}…</p>
        <button type="button" className="btn ghost" onClick={onLeave}>
          Back
        </button>
      </div>
    );
  if (isHsState(room.state)) return <HotSeatPlayer room={room as Room<HsState, HsAction>} onLeave={onLeave} />;
  return <PlayerScreen room={room as Room<VsState, VsAction>} onLeave={onLeave} />;
}

function PlayerScreen({ room, onLeave }: { room: Room<VsState, VsAction>; onLeave: () => void }) {
  const s = parseState(room.state);
  const remotes = useRef<Remotes>(new Map());
  const [myFinish, setMyFinish] = useState<{ race: number; ms: number } | null>(null);
  const leave = () => {
    room.leave();
    onLeave();
  };

  // the others' cars, from each state the host sends
  const race = s?.race ?? -1;
  useEffect(() => {
    remotes.current = new Map();
  }, [race]);
  useEffect(() => {
    if (!s || s.phase !== "race") return;
    for (const [id, p] of Object.entries(s.cars)) if (id !== room.me.id && isPub(p)) pushRemote(remotes.current, id, s.names[id] ?? "?", colorOf(s.racers, id), p);
  }, [room.state]); // eslint-disable-line react-hooks/exhaustive-deps

  // the finish time goes again every two seconds until the host has it
  const confirmed = !!s && s.finish[room.me.id] !== undefined;
  useEffect(() => {
    if (!myFinish || myFinish.race !== race || confirmed || s?.phase !== "race") return;
    const t = window.setInterval(() => room.send({ t: "fin", r: myFinish.race, ms: myFinish.ms }), 2000);
    return () => window.clearInterval(t);
  }, [myFinish, race, confirmed, s?.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s || s.phase === "lobby")
    return (
      <div className="arc-stage arc-rl-card">
        <RoomLobby room={room} gameId={GAME_ID} title={`Speedington City${s ? " · " + trackName(s.track) : ""}`} canStart={false} onLeave={leave} />
        {s && room.status === "open" && (
          <p className="arc-rl-note">
            {trackName(s.track)} · {s.laps} {s.laps === 1 ? "lap" : "laps"}. Keyboard: W A S D or the arrows, Space to drift. On a phone, use the buttons on screen.
          </p>
        )}
      </div>
    );

  if (s.phase === "results")
    return (
      <div className="arc-stage arc-rl-card">
        <RoomBar room={room} onLeave={leave} />
        <Results s={s} meId={room.me.id} />
        <p className="arc-rl-note">Waiting for {room.host?.name ?? "the host"} to start the next race…</p>
      </div>
    );

  const meIn = s.racers.includes(room.me.id);
  return (
    <div className="arc-stage arc-rl">
      <RoomBar room={room} onLeave={leave} />
      {(room.status === "reconnecting" || room.status === "closed" || room.status === "error") && (
        <p className="arc-rl-warnline" role="alert">
          {room.status === "reconnecting" ? "The host dropped out. Waiting for them to come back…" : (room.error ?? "The room closed.")}
        </p>
      )}
      {meIn ? (
        <Race
          key={s.race}
          trackId={s.track}
          laps={s.laps}
          slot={s.racers.indexOf(room.me.id)}
          remotes={remotes}
          pausable={false}
          onProgress={(c) => room.send({ t: "pos", r: s.race, p: pubOf(c) })}
          onFinish={(c) => {
            const ms = c.finished ?? 0;
            room.send({ t: "pos", r: s.race, p: pubOf(c) });
            room.send({ t: "fin", r: s.race, ms });
            setMyFinish({ race: s.race, ms });
          }}
          onQuit={leave}
          after={<Waiting s={s} meId={room.me.id} />}
        />
      ) : (
        <>
          <p className="arc-rl-note">A race is on. You'll be on the grid for the next one.</p>
          <Results s={s} meId={room.me.id} live />
        </>
      )}
    </div>
  );
}

/* =====================================================================================
   SHARED
   ===================================================================================== */

/** Over the screen once you're home: your place so far and who is still driving. */
function Waiting({ s, meId, onEnd }: { s: VsState; meId: string; onEnd?: () => void }) {
  const rows = standings(s);
  const me = rows.find((r) => r.id === meId);
  const still = rows.filter((r) => r.ms === null).length;
  const [left, setLeft] = useState(s.msLeft);
  useEffect(() => {
    const until = Date.now() + s.msLeft;
    setLeft(s.msLeft);
    if (!s.msLeft) return;
    const t = window.setInterval(() => setLeft(Math.max(0, until - Date.now())), 250);
    return () => window.clearInterval(t);
  }, [s.msLeft > 0, Math.round(s.msLeft / 1000)]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="arc-rl-wait">
      <h3>{me?.ms != null ? `P${me.rank} · ${formatTime(me.ms)}` : "Finished!"}</h3>
      <Board rows={rows} meId={meId} />
      {still > 0 && (
        <p className="arc-rl-note">
          {still} still racing{left > 0 ? ` · the race closes in ${Math.ceil(left / 1000)} s` : ""}
        </p>
      )}
      {onEnd && still > 0 && (
        <button type="button" className="btn sm" onClick={onEnd}>
          End the race now
        </button>
      )}
    </div>
  );
}

function Results({ s, meId, live }: { s: VsState; meId: string; live?: boolean }) {
  const rows = standings(s);
  const me = rows.find((r) => r.id === meId);
  return (
    <div className="arc-rl-results">
      <span className="arc-kicker">
        {trackName(s.track)} · {s.laps} {s.laps === 1 ? "lap" : "laps"}
        {live ? " · live" : " · results"}
      </span>
      {!live && me && (
        <h2 className="arc-rl-title">
          {me.rank === 1 && me.ms !== null ? (
            <>
              <Trophy aria-hidden /> You won!
            </>
          ) : me.ms !== null ? (
            `You finished P${me.rank}`
          ) : (
            "You didn't finish"
          )}
        </h2>
      )}
      <Board rows={rows} meId={meId} />
      {!live && rows.some((r) => r.ms === null) && <p className="arc-rl-note">DNF: not home within {FINISH_WAIT_MS / 1000} s of the winner.</p>}
    </div>
  );
}

function Board({ rows, meId }: { rows: ReturnType<typeof standings>; meId: string }) {
  const win = rows[0]?.ms ?? null;
  return (
    <ol className="arc-rl-board">
      {rows.map((r) => (
        <li key={r.id} className={(r.id === meId ? "me " : "") + (r.rank === 1 && r.ms !== null ? "first" : "")}>
          <span className="pos num">{r.rank}</span>
          <span className="name">{r.name}</span>
          <span className="time num">{r.ms !== null ? formatTime(r.ms) : "racing…"}</span>
          <span className="gap num">{r.ms !== null && win !== null && r.ms !== win ? `+${((r.ms - win) / 1000).toFixed(3)}` : ""}</span>
        </li>
      ))}
    </ol>
  );
}
