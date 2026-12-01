/* Speedington City Hot Seat, online: friends join the room from the lobby, then take turns. One player drives at a
   time on their own device; everyone else (the host's stream too) watches that car live (./Spectate.tsx).
   The rules are in ./hotseatLogic.ts, the tracks are built by ./gen.ts. No leaderboard: every track is new. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Dices, Flag, Fuel, RotateCcw, Settings2, Trophy } from "lucide-react";
import { useHostRoom } from "../room";
import { RoomBar, RoomLobby } from "../room/RoomLobby";
import type { Room, RoomPlayer } from "../room/types";
import { readLocal, writeLocal } from "../trivia/ui";
import { CAR_COLORS, formatTime, minRaceMs, type Ghost, type Track } from "./logic";
import { SCENERY, SIZES, generate, newSeed, type GenOpts, type GenScenery, type GenSize } from "./gen";
import {
  hsAddPlayers,
  hsCreate,
  hsDrop,
  hsEndTurn,
  hsPublic,
  hsRun,
  hsStandings,
  hsStart,
  hsTarget,
  hsToLobby,
  isHsPub,
  isHsState,
  tankFor,
  type HsAction,
  type HsGame,
  type HsPub,
  type HsRow,
  type HsState,
} from "./hotseatLogic";
import { Race } from "./Race";
import { Spectate } from "./Spectate";
import { trackPath } from "./tracks";
import { GAME_ID } from "./Versus";

const KEY = "bn-rally-hotseat";
const ROOM_TITLE = "Speedington City · Hot Seat";

function loadGen(): GenOpts {
  const d: GenOpts = { seed: newSeed(), size: "m", scenery: "canyon" };
  try {
    const v = JSON.parse(readLocal(KEY) ?? "null") as Partial<GenOpts> | null;
    if (!v) return d;
    // a new track every time you come back; the rest as you left it
    return {
      seed: d.seed,
      size: SIZES.some((s) => s.id === v.size) ? (v.size as GenSize) : d.size,
      scenery: v.scenery && v.scenery in SCENERY ? v.scenery : d.scenery,
    };
  } catch {
    return d;
  }
}

const hex = (c: number) => "#" + c.toString(16).padStart(6, "0");
const fuelLabel = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const colorOf = (order: readonly string[], id: string) => CAR_COLORS[Math.max(0, order.indexOf(id)) % CAR_COLORS.length];

/** The track a game is on (the same on every device: it is built from the options). */
const useTrack = (g: GenOpts) => useMemo(() => generate({ seed: g.seed, size: g.size, scenery: g.scenery }), [g.seed, g.size, g.scenery]);

/** Your own best run this game, as a ghost (kept on your device). */
function useMyGhost(gameKey: string) {
  const [ghost, setGhost] = useState<Ghost | null>(null);
  useEffect(() => setGhost(null), [gameKey]);
  const offer = (g: Ghost) => setGhost((old) => (!old || g.ms < old.ms ? g : old));
  return [ghost, offer] as const;
}

/* =====================================================================================
   HOST
   ===================================================================================== */

export function HotSeatHost({ onLeave, onPlay }: { onLeave: () => void; onPlay: () => void }) {
  const room = useHostRoom<HsState, HsAction>(GAME_ID, ROOM_TITLE);
  const [game, setGame] = useState<HsGame>(() => hsCreate(loadGen()));
  const gameRef = useRef(game);
  gameRef.current = game;
  const roomRef = useRef(room);
  roomRef.current = room;
  const car = useRef<HsPub | null>(null);
  const [carTick, setCarTick] = useState(0);
  const track = useTrack(game.gen);
  const minMs = minRaceMs(track, 1);
  const tank = tankFor(track);

  const setGen = (gen: GenOpts) => {
    writeLocal(KEY, JSON.stringify(gen));
    setGame((g) => (g.phase === "lobby" ? { ...g, gen } : g));
  };

  const hereIds = useMemo(() => room.players.map((p) => p.id), [room.players]);
  useEffect(() => setGame((g) => hsDrop(hsAddPlayers(g, room.players), hereIds)), [room.players, hereIds]);

  useEffect(
    () =>
      room.onAction((from: RoomPlayer, a: HsAction) => {
        const g = gameRef.current;
        if (from.id === roomRef.current.me.id || !a || typeof a !== "object" || g.phase !== "play" || from.id !== g.driver || a.turn !== g.turn) return;
        if (a.t === "pos" && isHsPub(a.p)) {
          car.current = a.p;
          setCarTick((n) => n + 1);
        } else if (a.t === "run") setGame((x) => hsRun(x, from.id, a, minMs));
        else if (a.t === "end") setGame((x) => hsEndTurn(x, from.id, { turn: a.turn, fuel: a.fuel, best: typeof a.best === "number" ? a.best : null }, minMs));
      }),
    [room.onAction, minMs],
  );

  // a new driver: forget the last car
  useEffect(() => {
    car.current = null;
  }, [game.turn]);

  const send = () => {
    const r = roomRef.current;
    if (r.status !== "closed" && r.status !== "error") r.setState(hsPublic(gameRef.current, car.current));
  };
  useEffect(send, [game, room.status, hereIds.join()]);
  useEffect(() => {
    if (game.phase !== "play") return;
    const t = window.setInterval(send, 150);
    return () => window.clearInterval(t);
  }, [game.phase]);
  useEffect(() => {
    roomRef.current.setPhase(game.phase === "lobby" ? "lobby" : game.phase === "results" ? "ended" : "playing", ROOM_TITLE);
  }, [game.phase]);

  const others = room.players.filter((p) => p.id !== room.me.id);
  const start = () => {
    car.current = null;
    setGame((g) => hsStart(hsAddPlayers(g, room.players), [room.me.id, ...others.map((p) => p.id)], tank));
    onPlay();
  };
  const leave = () => {
    room.leave();
    onLeave();
  };

  // the host drives too: their messages go straight into the game
  const me = room.me.id;
  const s = hsPublic(game, car.current);
  void carTick;

  if (game.phase === "lobby")
    return (
      <div className="arc-stage arc-rl-card">
        <RoomLobby
          room={room}
          gameId={GAME_ID}
          title={ROOM_TITLE}
          canStart={others.length > 0 && room.status === "open"}
          onStart={start}
          onLeave={leave}
          kind="Hot Seat room"
          startHint="Waiting for someone to join"
        >
          <TrackBuilder gen={game.gen} track={track} tank={tank} onChange={setGen} />
        </RoomLobby>
      </div>
    );

  if (game.phase === "results")
    return (
      <div className="arc-stage arc-rl-card">
        <RoomBar room={room} onLeave={leave} />
        <Final s={s} meId={me} track={track} />
        <div className="arc-hostbar inline">
          <button type="button" onClick={leave}>
            <Settings2 /> Close room
          </button>
          <button type="button" onClick={() => setGame(hsToLobby)}>
            <Flag /> New track
          </button>
          <button type="button" className="pri" onClick={start} disabled={others.length === 0}>
            <RotateCcw /> Rematch on this track
          </button>
        </div>
      </div>
    );

  return (
    <div className="arc-stage arc-rl">
      <RoomBar room={room} onLeave={leave} />
      <Play
        s={s}
        meId={me}
        track={track}
        onPos={(p) => {
          car.current = p;
        }}
        onRun={(ms) => setGame((g) => hsRun(g, me, { turn: g.turn, ms }, minMs))}
        onEnd={(turn, fuel, best) => setGame((g) => hsEndTurn(g, me, { turn, fuel, best }, minMs))}
        onQuit={leave}
      />
    </div>
  );
}

/* =====================================================================================
   PLAYER
   ===================================================================================== */

export function HotSeatPlayer({ room, onLeave }: { room: Room<HsState, HsAction>; onLeave: () => void }) {
  const s = isHsState(room.state) ? room.state : null;
  const track = useTrack(s?.gen ?? { seed: 1, size: "m", scenery: "canyon" });
  const leave = () => {
    room.leave();
    onLeave();
  };
  // the end of my turn goes again every second and a half until the host has moved on
  const [pending, setPending] = useState<{ turn: number; fuel: number; best: number | null } | null>(null);
  const turn = s?.turn ?? -1;
  useEffect(() => {
    if (!pending || pending.turn !== turn) return;
    const go = () => room.send({ t: "end", ...pending });
    go();
    const t = window.setInterval(go, 1500);
    return () => window.clearInterval(t);
  }, [pending, turn]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s || s.phase === "lobby")
    return (
      <div className="arc-stage arc-rl-card">
        <RoomLobby room={room} gameId={GAME_ID} title={ROOM_TITLE} kind="Hot Seat room" canStart={false} onLeave={leave} />
        {s && room.status === "open" && (
          <div className="arc-rl-gen">
            <GenMap track={track} />
            <div className="arc-rl-gen-opts">
              <b className="arc-rl-gen-name">{track.def.name}</b>
              <TrackFacts track={track} tank={tankFor(track)} />
            </div>
          </div>
        )}
      </div>
    );

  if (s.phase === "results")
    return (
      <div className="arc-stage arc-rl-card">
        <RoomBar room={room} onLeave={leave} />
        <Final s={s} meId={room.me.id} track={track} />
        <p className="arc-rl-note">Waiting for {room.host?.name ?? "the host"} to start the next game…</p>
      </div>
    );

  return (
    <div className="arc-stage arc-rl">
      <RoomBar room={room} onLeave={leave} />
      {(room.status === "reconnecting" || room.status === "closed" || room.status === "error") && (
        <p className="arc-rl-warnline" role="alert">
          {room.status === "reconnecting" ? "The host dropped out. Waiting for them to come back…" : (room.error ?? "The room closed.")}
        </p>
      )}
      <Play
        s={s}
        meId={room.me.id}
        track={track}
        onPos={(p) => room.send({ t: "pos", turn: s.turn, p })}
        onRun={(ms) => room.send({ t: "run", turn: s.turn, ms })}
        onEnd={(t, fuel, best) => setPending({ turn: t, fuel, best })}
        onQuit={leave}
      />
    </div>
  );
}

/* =====================================================================================
   SHARED
   ===================================================================================== */

/** During a game: you drive when it's your turn, otherwise you watch whoever does. */
function Play({
  s,
  meId,
  track,
  onPos,
  onRun,
  onEnd,
  onQuit,
}: {
  s: HsState;
  meId: string;
  track: Track;
  onPos: (p: HsPub) => void;
  onRun: (ms: number) => void;
  onEnd: (turn: number, fuel: number, best: number | null) => void;
  onQuit: () => void;
}) {
  const [ghost, offerGhost] = useMyGhost(`${s.gen.seed}:${s.order.join()}:${s.tank}`);
  const target = hsTarget(s);
  const beat = target ? { ms: target.ms, name: s.names[target.id] ?? "?" } : null;
  // the driver's fuel as it burns (the game only stores it at the end of the turn)
  const rows = hsStandings(s).map((r) => (r.id === s.driver && s.car ? { ...r, fuel: Math.min(r.fuel, s.car[4]) } : r));
  const driverName = s.driver ? (s.names[s.driver] ?? "?") : "";
  const stage = s.stage === "opening" ? `Opening ${s.order.indexOf(s.driver ?? "") + 1}/${s.order.length}` : `${rows.filter((r) => !r.out).length} left`;
  const mine = s.driver === meId;
  const turn = s.turn;
  return (
    <>
      <p className="arc-rl-stage">
        <b>{mine ? "Your turn" : `${driverName} is driving`}</b> · {stage}
      </p>
      {mine ? (
        <Race
          key={turn}
          custom={track}
          laps={1}
          slot={0}
          carColor={colorOf(s.order, meId)}
          ghost={ghost}
          pausable={false}
          fuel={(s.fuel[meId] ?? 0) / 1000}
          fuelTank={s.tank / 1000}
          beat={beat}
          endsTurn={(ms) => s.stage === "opening" || target === null || ms < target.ms}
          progressEvery={0.1}
          onProgress={(c, fuel, run) => onPos([Math.round(c.x * 10) / 10, Math.round(c.z * 10) / 10, Math.round(c.h * 100) / 100, Math.round(c.finished ?? c.t * 1000), Math.round(fuel * 1000), c.drift ? 1 : 0, run])}
          onFinish={(c, frames) => {
            const ms = c.finished ?? 0;
            onRun(ms);
            offerGhost({ track: track.def.id, ms, f: [...frames] });
          }}
          onTurnEnd={(r) => onEnd(turn, Math.round(r.fuel * 1000), r.best)}
          onQuit={onQuit}
        />
      ) : (
        <Spectate key={turn} track={track} car={s.car} name={driverName} color={colorOf(s.order, s.driver ?? "")} tank={s.tank} beat={beat} />
      )}
      <Standings rows={rows} meId={meId} driver={s.driver} order={s.order} tank={s.tank} />
    </>
  );
}

function Standings({ rows, meId, driver, order, tank }: { rows: HsRow[]; meId: string; driver?: string | null; order: string[]; tank: number }) {
  const lead = rows[0]?.best ?? null;
  return (
    <ol className="arc-rl-board arc-rl-hsboard">
      {rows.map((r) => (
        <li key={r.id} className={(r.id === meId ? "me " : "") + (r.rank === 1 && !r.out && r.best !== null ? "first " : "") + (r.out ? "out " : "") + (r.id === driver ? "driving" : "")}>
          <span className="pos num">{r.out ? "✕" : r.rank}</span>
          <span className="name" style={{ borderLeft: `4px solid ${hex(colorOf(order, r.id))}`, paddingLeft: 8 }}>
            {r.name}
            {r.id === driver ? " · driving" : r.out ? " · out" : ""}
          </span>
          <span className="time num">{r.best !== null ? formatTime(r.best) : "–"}</span>
          <span className="gap num">
            {r.out ? (r.best !== null && lead !== null && r.best !== lead ? `+${((r.best - lead) / 1000).toFixed(3)}` : "") : <FuelMini ms={r.fuel} tank={tank} />}
          </span>
        </li>
      ))}
    </ol>
  );
}

function FuelMini({ ms, tank }: { ms: number; tank: number }) {
  return (
    <span className="arc-rl-fuelmini" title={`${fuelLabel(ms)} of fuel left`}>
      <Fuel aria-hidden />
      <span className="arc-rl-fuelbar">
        <span style={{ width: `${tank > 0 ? Math.round((ms / tank) * 100) : 0}%` }} />
      </span>
    </span>
  );
}

function Final({ s, meId, track }: { s: HsState; meId: string; track: Track }) {
  const win = s.winner ? s.names[s.winner] : null;
  return (
    <div className="arc-rl-results">
      <span className="arc-kicker">
        {track.def.name} · {Math.round(track.length)} m · results
      </span>
      <h2 className="arc-rl-title">
        {s.winner === meId ? (
          <>
            <Trophy aria-hidden /> You won!
          </>
        ) : win ? (
          `${win} wins`
        ) : (
          "Nobody won"
        )}
      </h2>
      <Standings rows={hsStandings(s)} meId={meId} order={s.order} tank={s.tank} />
    </div>
  );
}

/** Length and fuel, one line. */
function TrackFacts({ track, tank }: { track: Track; tank: number }) {
  return (
    <span className="arc-rl-facts num">
      <span>{Math.round(track.length)} m</span>
      <span>
        <Fuel aria-hidden /> {fuelLabel(tank)}
      </span>
    </span>
  );
}

/** The track, seen from above: start (yellow) and, on a sprint, the finish (red). */
export function GenMap({ track, size = 160 }: { track: Track; size?: number }) {
  const { d, map } = useMemo(() => trackPath(track, size, 10), [track, size]);
  const [sx, sy] = map(track.xs[track.start], track.zs[track.start]);
  const [fx, fy] = map(track.xs[track.finish], track.zs[track.finish]);
  return (
    <svg className="arc-rl-tmap arc-rl-genmap" viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-label={`Map of ${track.def.name}`}>
      <path d={d} />
      {!track.closed && <circle className="fin" cx={fx} cy={fy} r={6} />}
      <circle cx={sx} cy={sy} r={6} />
    </svg>
  );
}

function Choice<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: { id: T; name: string }[]; onPick: (v: T) => void }) {
  return (
    <div className="arc-rl-laps-pick" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      {options.map((o) => (
        <button key={String(o.id)} type="button" role="radio" aria-checked={value === o.id} onClick={() => onPick(o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

function TrackBuilder({ gen: g, track, tank, onChange }: { gen: GenOpts; track: Track; tank: number; onChange: (g: GenOpts) => void }) {
  const set = (o: Partial<GenOpts>) => onChange({ ...g, ...o });
  return (
    <div className="arc-rl-gen">
      <GenMap track={track} />
      <div className="arc-rl-gen-opts">
        <b className="arc-rl-gen-name">{track.def.name}</b>
        <TrackFacts track={track} tank={tank} />
        <Choice<GenSize> label="Size" value={g.size} options={SIZES} onPick={(size) => set({ size })} />
        <Choice<GenScenery> label="Scenery" value={g.scenery} options={(Object.keys(SCENERY) as GenScenery[]).map((id) => ({ id, name: SCENERY[id].name }))} onPick={(scenery) => set({ scenery })} />
        <button type="button" className="btn" onClick={() => set({ seed: newSeed() })}>
          <Dices aria-hidden /> New track
        </button>
      </div>
    </div>
  );
}
