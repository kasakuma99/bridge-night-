/* Bridge Rally: pieces of the setup screen used by solo and the Versus lobby. */
import { useMemo } from "react";
import { LAPS, LAP_CHOICES, formatTime, parseGhost, type TrackId } from "./logic";
import { readLocal } from "../trivia/ui";
import { TRACK_DEFS, getTrack, trackPath } from "./tracks";

export interface Setup {
  mode: "solo" | "versus";
  track: TrackId;
  /** Solo and Versus. Solo races go on the board for their track and lap count. */
  laps: number;
  ghost: boolean;
}

export { LAP_CHOICES };

/** Your best run on a track, one per lap count (three laps keeps the old key, so saved ghosts stay). */
export const ghostKey = (t: TrackId, laps = LAPS) => (laps === LAPS ? `bn-rally-ghost:${t}` : `bn-rally-ghost:${t}:${laps}`);
export const loadGhost = (t: TrackId, laps = LAPS) => parseGhost(readLocal(ghostKey(t, laps)), t);

/** A small map of a track. */
export function TrackMap({ track, size = 96 }: { track: TrackId; size?: number }) {
  const { d, map } = useMemo(() => trackPath(getTrack(track), size), [track, size]);
  const t = getTrack(track);
  const [sx, sy] = map(t.xs[0], t.zs[0]);
  return (
    <svg className="arc-rl-tmap" viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden>
      <path d={d} />
      <circle cx={sx} cy={sy} r={3.5} />
    </svg>
  );
}

export function TrackPicker({ value, onPick, showBest, laps = LAPS }: { value: TrackId; onPick: (t: TrackId) => void; showBest?: boolean; laps?: number }) {
  return (
    <div className="arc-rl-tracks" role="radiogroup" aria-label="Track">
      {TRACK_DEFS.map((d) => {
        const best = showBest ? loadGhost(d.id, laps)?.ms : undefined;
        return (
          <button key={d.id} type="button" role="radio" aria-checked={value === d.id} className="arc-rl-track" onClick={() => onPick(d.id)}>
            <TrackMap track={d.id} />
            <span>
              <b>{d.name}</b>
              <small>{d.blurb}</small>
              <small className="num">
                {Math.round(getTrack(d.id).length)} m a lap{best ? ` · your best ${formatTime(best)} (${laps} ${laps === 1 ? "lap" : "laps"})` : ""}
              </small>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function LapPicker({ value, onPick }: { value: number; onPick: (n: number) => void }) {
  return (
    <div className="arc-rl-laps-pick" role="radiogroup" aria-label="Laps">
      <span>Laps</span>
      {LAP_CHOICES.map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => onPick(n)}>
          {n}
        </button>
      ))}
    </div>
  );
}
