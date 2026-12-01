/* Speedington City: setup screen and solo races. The race itself is ./Race.tsx, Versus is ./Versus.tsx,
   Hot Seat (online turns on a track built for you) is ./HotSeat.tsx, the rules ./logic.ts. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Flag, RotateCcw, Settings2, Trophy } from "lucide-react";
import type { MinigameProps } from "../types";
import { readLocal, writeLocal } from "../trivia/ui";
import { LAPS, formatTime, minRaceMs, type Ghost, type TrackId } from "./logic";
import { LAP_CHOICES, LapPicker, TrackPicker, ghostKey, loadGhost, type Setup } from "./pickers";
import { Race } from "./Race";
import { TRACK_DEFS, boardOf, getTrack, isTrackId } from "./tracks";
import { VersusHost, VersusPlayer, hostRoomSaved } from "./Versus";
import { HotSeatHost } from "./HotSeat";
import "./rally.css";

const SETUP_KEY = "bn-rally-setup";

function loadSetup(): Setup {
  const d: Setup = { mode: "solo", track: "meadow", laps: LAPS, ghost: true };
  try {
    const v = JSON.parse(readLocal(SETUP_KEY) ?? "null") as Partial<Setup> | null;
    if (!v) return d;
    return {
      mode: v.mode === "versus" || v.mode === "hotseat" ? v.mode : "solo",
      track: isTrackId(v.track) ? v.track : d.track,
      laps: LAP_CHOICES.includes(v.laps as number) ? (v.laps as number) : d.laps,
      ghost: v.ghost !== false,
    };
  } catch {
    return d;
  }
}

interface Result {
  track: TrackId;
  /** How many laps the race was. */
  lapCount: number;
  ms: number;
  laps: number[];
  /** Your best before this race (null = first time). */
  before: number | null;
}

type View = { k: "setup" } | { k: "solo"; track: TrackId; laps: number; round: number } | { k: "done"; r: Result } | { k: "host" } | { k: "join"; code: string } | { k: "hotseat" };

export default function SpeedingtonCity({ onScore, onExit, onPlay, joinCode }: MinigameProps) {
  const [setup, setSetup] = useState(loadSetup);
  // a room this tab hosts survives a reload (Versus or Hot Seat, whichever you had picked)
  const [view, setView] = useState<View>(() => (joinCode ? { k: "join", code: joinCode } : hostRoomSaved() ? (setup.mode === "hotseat" ? { k: "hotseat" } : { k: "host" }) : { k: "setup" }));
  useEffect(() => writeLocal(SETUP_KEY, JSON.stringify(setup)), [setup]);

  const onPlayRef = useRef(onPlay);
  useEffect(() => {
    onPlayRef.current = onPlay;
  });
  const playKey = view.k === "solo" ? `solo-${view.round}` : view.k === "host" || view.k === "join" || view.k === "hotseat" ? view.k : "";
  useEffect(() => {
    if (playKey) onPlayRef.current?.();
  }, [playKey]);

  const [lastJoin, setLastJoin] = useState(joinCode);
  if (joinCode !== lastJoin) {
    setLastJoin(joinCode);
    if (joinCode) setView({ k: "join", code: joinCode });
  }

  const round = useRef(0);
  const startSolo = (track: TrackId, laps: number) => {
    round.current += 1;
    setView({ k: "solo", track, laps, round: round.current });
  };
  const start = (s: Setup) => {
    setSetup(s);
    if (s.mode === "solo") startSolo(s.track, s.laps);
    else if (s.mode === "hotseat") setView({ k: "hotseat" });
    else setView({ k: "host" });
  };
  const toSetup = () => setView({ k: "setup" });

  const finishSolo = useCallback(
    (track: TrackId, lapCount: number, ms: number, laps: number[], frames: number[]) => {
      const old = loadGhost(track, lapCount);
      if (!old || ms < old.ms) writeLocal(ghostKey(track, lapCount), JSON.stringify({ track, ms, f: frames } satisfies Ghost));
      if (ms >= minRaceMs(getTrack(track), lapCount)) onScore(boardOf(track, lapCount), ms);
      window.setTimeout(() => setView({ k: "done", r: { track, lapCount, ms, laps, before: old?.ms ?? null } }), 1400);
    },
    [onScore],
  );

  return <div className="arc-rl-root">{screen()}</div>;

  function screen() {
    switch (view.k) {
      case "solo":
        return <Solo key={view.round} track={view.track} laps={view.laps} ghostOn={setup.ghost} onDone={finishSolo} onRestart={() => startSolo(view.track, view.laps)} onQuit={toSetup} />;
      case "done":
        return <SoloResult r={view.r} onAgain={() => startSolo(view.r.track, view.r.lapCount)} onSetup={toSetup} onExit={onExit} />;
      case "host":
        return <VersusHost setup={setup} onSetup={(s) => setSetup(s)} onLeave={toSetup} onPlay={() => onPlayRef.current?.()} />;
      case "join":
        return <VersusPlayer code={view.code} onLeave={onExit} />;
      case "hotseat":
        return <HotSeatHost onLeave={toSetup} onPlay={() => onPlayRef.current?.()} />;
      default:
        return <SetupScreen setup={setup} onStart={start} onExit={onExit} />;
    }
  }
}

function Solo({ track, laps, ghostOn, onDone, onRestart, onQuit }: { track: TrackId; laps: number; ghostOn: boolean; onDone: (t: TrackId, lapCount: number, ms: number, laps: number[], frames: number[]) => void; onRestart: () => void; onQuit: () => void }) {
  const ghost = useMemo(() => (ghostOn ? loadGhost(track, laps) : null), [ghostOn, track, laps]);
  return (
    <Race
      trackId={track}
      laps={laps}
      slot={0}
      ghost={ghost}
      pausable
      onFinish={(c, frames) => onDone(track, laps, c.finished ?? 0, [...c.laps], [...frames])}
      onRestart={onRestart}
      onQuit={onQuit}
    />
  );
}

function SoloResult({ r, onAgain, onSetup, onExit }: { r: Result; onAgain: () => void; onSetup: () => void; onExit: () => void }) {
  const def = TRACK_DEFS.find((d) => d.id === r.track)!;
  const pb = r.before === null || r.ms < r.before;
  const bestLap = Math.min(...r.laps);
  return (
    <div className="arc-stage arc-rl-card">
      <span className="arc-kicker">
        {def.name} · {r.lapCount} {r.lapCount === 1 ? "lap" : "laps"} · finished
      </span>
      <p className="arc-rl-big num">{formatTime(r.ms)}</p>
      <p className={"arc-rl-pb" + (pb ? " is-pb" : "")}>
        {pb ? (
          <>
            <Trophy aria-hidden /> {r.before === null ? "Your first time here. Your ghost is saved." : `New personal best, ${((r.before - r.ms) / 1000).toFixed(3)} s faster. Your ghost is saved.`}
          </>
        ) : (
          <>Your best is {formatTime(r.before!)} (+{((r.ms - r.before!) / 1000).toFixed(3)} s)</>
        )}
      </p>
      <ol className="arc-rl-laps">
        {r.laps.map((l, i) => (
          <li key={i} className={l === bestLap ? "best" : ""}>
            <span>Lap {i + 1}</span>
            <b className="num">{formatTime(l)}</b>
          </li>
        ))}
      </ol>
      <div className="arc-rl-row">
        <button className="btn pri" onClick={onAgain} autoFocus>
          <RotateCcw aria-hidden /> Race again
        </button>
        <button className="btn" onClick={onSetup}>
          <Settings2 aria-hidden /> Change track
        </button>
        <button className="btn ghost" onClick={onExit}>
          Back to Arcade
        </button>
      </div>
    </div>
  );
}

function SetupScreen({ setup, onStart, onExit }: { setup: Setup; onStart: (s: Setup) => void; onExit: () => void }) {
  const [s, setS] = useState(setup);
  const solo = s.mode === "solo";
  const hot = s.mode === "hotseat";
  return (
    <div className="arc-stage arc-rl-card arc-rl-setup">
      <h2 className="arc-rl-title">Speedington City</h2>
      <div className="arc-rl-modes" role="radiogroup" aria-label="Mode">
        <button type="button" role="radio" aria-checked={solo} onClick={() => setS({ ...s, mode: "solo" })}>
          <b>Solo</b> Time trial
        </button>
        <button type="button" role="radio" aria-checked={s.mode === "versus"} onClick={() => setS({ ...s, mode: "versus" })}>
          <b>Versus</b> Race live
        </button>
        <button type="button" role="radio" aria-checked={hot} onClick={() => setS({ ...s, mode: "hotseat" })}>
          <b>Hot Seat</b> Take turns, with fuel
        </button>
      </div>
      {!hot && <TrackPicker value={s.track} onPick={(track) => setS({ ...s, track })} showBest laps={s.laps} />}
      {!hot && <LapPicker value={s.laps} onPick={(laps) => setS({ ...s, laps })} />}
      {solo && (
        <label className="arc-rl-check">
          <input type="checkbox" checked={s.ghost} onChange={(e) => setS({ ...s, ghost: e.target.checked })} /> Race my ghost
        </label>
      )}
      <div className="arc-rl-row">
        <button className="btn pri" onClick={() => onStart(s)} autoFocus>
          <Flag aria-hidden /> {solo ? "Start race" : "Open a room"}
        </button>
        <button className="btn ghost" onClick={onExit}>
          Back
        </button>
      </div>
    </div>
  );
}
