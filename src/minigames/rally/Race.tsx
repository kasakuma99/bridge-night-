/* Bridge Rally: one race on screen (solo and Versus). Runs the car (./logic.ts) and the 3D view (./scene.ts) every frame,
   draws the HUD and the mini map, and reports progress and the finish to the screen around it. */
import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Wind } from "lucide-react";
import {
  CAR_COLORS,
  GHOST_STEP,
  NO_INPUT,
  angleDiff,
  botInput,
  collide,
  formatTime,
  ghostAt,
  ghostPush,
  newCar,
  respawn,
  speedOf,
  stepCar,
  type Body,
  type Car,
  type CarPub,
  type Ghost,
  type Input,
  type TrackId,
} from "./logic";
import { getTrack, trackPath } from "./tracks";
import type { CarDraw, RallyView } from "./scene";

/* ---------- the other cars (Versus), smoothed ---------- */

export interface Remote {
  name: string;
  color: number;
  /** Newest last; positions as they arrived. */
  buf: { t: number; p: CarPub }[];
  /** When we last heard of this car (even if it hadn't moved). */
  seen: number;
}
export type Remotes = Map<string, Remote>;

/** Shown this far in the past, so there is always a position on each side to blend between. */
const INTERP_MS = 350;
/** A car not heard of for this long (the player dropped out) can be driven through. */
const STALE_MS = 2000;

export function pushRemote(m: Remotes, id: string, name: string, color: number, p: CarPub, now = performance.now()) {
  let r = m.get(id);
  if (!r) {
    r = { name, color, buf: [], seen: now };
    m.set(id, r);
  }
  r.seen = now;
  r.name = name;
  r.color = color;
  const last = r.buf[r.buf.length - 1];
  if (last && last.p.every((v, i) => v === p[i])) return;
  r.buf.push({ t: now, p });
  if (r.buf.length > 12) r.buf.shift();
}

function sampleRemote(r: Remote, at: number): CarPub | null {
  const b = r.buf;
  if (!b.length) return null;
  if (at <= b[0].t) return b[0].p;
  for (let i = b.length - 1; i > 0; i--) {
    const a = b[i - 1];
    const c = b[i];
    if (at >= a.t && at <= c.t) {
      const u = (at - a.t) / (c.t - a.t || 1);
      return [a.p[0] + (c.p[0] - a.p[0]) * u, a.p[1] + (c.p[1] - a.p[1]) * u, a.p[2] + angleDiff(c.p[2], a.p[2]) * u, a.p[3] + (c.p[3] - a.p[3]) * u];
    }
  }
  return b[b.length - 1].p;
}

/* ---------- controls ---------- */

const KEYMAP: Record<string, keyof Input> = {
  w: "gas",
  arrowup: "gas",
  s: "brake",
  arrowdown: "brake",
  a: "left",
  arrowleft: "left",
  d: "right",
  arrowright: "right",
  " ": "drift",
  shift: "drift",
};

/** Dev builds only: ?autopilot lets the test driver steer (for trying Versus and the results in two tabs). */
const AUTOPILOT = import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).has("autopilot");

/** Seconds of 3-2-1 before the green light. */
export const COUNTDOWN = 3;

interface Hud {
  count: number;
  lap: number;
  t: number;
  last: number | null;
  best: number | null;
  kmh: number;
  pos: number;
  of: number;
  wrong: boolean;
  offroad: boolean;
  finished: number | null;
  ghostGap: number | null;
  boost: boolean;
  dots: { key: string; x: number; z: number; color: number; me?: boolean; ghost?: boolean }[];
}

export interface RaceProps {
  trackId: TrackId;
  laps: number;
  /** Grid slot (0 = pole); also picks your colour. */
  slot: number;
  ghost?: Ghost | null;
  remotes?: MutableRefObject<Remotes>;
  /** Solo: Esc pauses. Versus: the race goes on. */
  pausable: boolean;
  /** About four times a second once the race is on (Versus: tell the others). */
  onProgress?: (c: Car) => void;
  /** Once, when you cross the line on the last lap. frames = your run for a ghost. */
  onFinish: (c: Car, frames: number[]) => void;
  onRestart?: () => void;
  onQuit: () => void;
  /** Over the screen after you finish. */
  after?: ReactNode;
}

export function Race({ trackId, laps, slot, ghost, remotes, pausable, onProgress, onFinish, onRestart, onQuit, after }: RaceProps) {
  const track = getTrack(trackId);
  const color = CAR_COLORS[slot % CAR_COLORS.length];
  const canvas = useRef<HTMLCanvasElement>(null);
  const keys = useRef<Input>({ ...NO_INPUT });
  const touch = useRef<Input>({ ...NO_INPUT });
  const reset = useRef(false);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const [failed, setFailed] = useState<string | null>(null);
  const [hud, setHud] = useState<Hud>(() => ({ count: COUNTDOWN, lap: 1, t: 0, last: null, best: null, kmh: 0, pos: 1, of: 1, wrong: false, offroad: false, finished: null, ghostGap: null, boost: false, dots: [] }));
  const cbs = useRef({ onProgress, onFinish });
  cbs.current = { onProgress, onFinish };
  const map = useMemo(() => trackPath(track, 120), [track]);

  useEffect(() => {
    let live = true;
    let raf = 0;
    let ro: ResizeObserver | null = null;
    let view: RallyView | null = null;
    import("./scene")
      .then(({ RallyView }) => {
        if (!live || !canvas.current) return;
        try {
          view = new RallyView(canvas.current, track);
        } catch {
          setFailed("This browser can't run 3D (WebGL is off or not supported).");
          return;
        }
        const v = view;
        const fit = () => {
          const r = canvas.current?.getBoundingClientRect();
          if (r) v.resize(r.width, r.height);
        };
        fit();
        ro = new ResizeObserver(fit);
        ro.observe(canvas.current);

        const car: Car = newCar(track, slot);
        const frames: number[] = [];
        let clock = 0;
        let last = performance.now();
        let hudAt = 0;
        let sentAt = -1;
        let reported = false;
        let resetAt = -10;

        const frame = (now: number) => {
          raf = requestAnimationFrame(frame);
          const dt = Math.min(0.05, (now - last) / 1000);
          last = now;
          const halt = pausedRef.current;

          // the other racers where you see them; the ones still racing are solid
          const seen: { id: string; r: Remote; p: CarPub; solid: Body | null }[] = [];
          if (remotes) {
            const at = now - INTERP_MS;
            const home = laps * track.length;
            for (const [id, r] of remotes.current) {
              const p = sampleRemote(r, at);
              if (!p) continue;
              const q = sampleRemote(r, at - 100) ?? p;
              const solid = now - r.seen < STALE_MS && p[3] < home ? { x: p[0], z: p[1], h: p[2], vx: (p[0] - q[0]) * 10, vz: (p[1] - q[1]) * 10 } : null;
              seen.push({ id, r, p, solid });
            }
          }

          if (!halt) {
            clock += dt;
            const k = keys.current;
            const tt = touch.current;
            const input: Input = AUTOPILOT ? botInput(track, car) : { gas: k.gas || tt.gas, brake: k.brake || tt.brake, left: k.left || tt.left, right: k.right || tt.right, drift: k.drift || tt.drift };
            if (reset.current) {
              reset.current = false;
              if (clock - resetAt > 1 && clock > COUNTDOWN && car.finished === null) {
                resetAt = clock;
                respawn(track, car);
              }
            }
            if (clock >= COUNTDOWN) {
              const ev = stepCar(track, car, input, dt, laps);
              if (car.finished === null) for (const o of seen) if (o.solid) collide(car, o.solid);
              while (car.finished === null && frames.length / 3 <= car.t / GHOST_STEP) ghostPush(frames, car);
              if (ev.includes("finish") && !reported) {
                reported = true;
                ghostPush(frames, car);
                cbs.current.onFinish(car, frames);
              }
              if (clock - sentAt >= 0.25) {
                sentAt = clock;
                cbs.current.onProgress?.(car);
              }
            }
          }

          const others: CarDraw[] = [];
          const dots: Hud["dots"] = [];
          if (ghost) {
            const g = ghostAt(ghost, clock >= COUNTDOWN ? car.t : 0);
            if (g) {
              others.push({ key: "ghost", ...g, color: 0xffffff, ghost: true, speed: 30 });
              dots.push({ key: "ghost", x: g.x, z: g.z, color: 0xffffff, ghost: true });
            }
          }
          let ahead = 0;
          let count = 1;
          for (const { id, r, p, solid } of seen) {
            count++;
            const newest = r.buf[r.buf.length - 1].p;
            if (newest[3] > car.dist) ahead++;
            // finished or gone: see-through, so nobody wonders why they can drive through it
            others.push({ key: solid ? id : id + ":ghost", x: p[0], z: p[1], h: p[2], color: r.color, label: r.name, speed: 25, ghost: !solid });
            dots.push({ key: id, x: p[0], z: p[1], color: r.color });
          }
          const sp = speedOf(car);
          v.render({ key: "me", x: car.x, z: car.z, h: car.h, color, steer: car.steer, speed: sp }, others, halt ? 0 : dt);

          if (now - hudAt > 100) {
            hudAt = now;
            dots.push({ key: "me", x: car.x, z: car.z, color, me: true });
            let ghostGap: number | null = null;
            if (ghost && clock > COUNTDOWN + 1 && car.finished === null) {
              // the ghost's time at the place you are now, compared with yours
              const f = ghost.f;
              let bi = -1;
              let bd = 400;
              const from = Math.max(0, Math.floor(car.t / GHOST_STEP) - 80);
              const to = Math.min(f.length / 3 - 1, Math.floor(car.t / GHOST_STEP) + 80);
              for (let i = from; i <= to; i++) {
                const d = (f[i * 3] - car.x) ** 2 + (f[i * 3 + 1] - car.z) ** 2;
                if (d < bd) {
                  bd = d;
                  bi = i;
                }
              }
              if (bi >= 0) ghostGap = car.t - bi * GHOST_STEP;
            }
            setHud({
              count: Math.max(0, COUNTDOWN - clock),
              lap: Math.min(laps, car.lap + 1),
              t: car.finished ?? Math.round(car.t * 1000),
              last: car.laps.length ? car.laps[car.laps.length - 1] : null,
              best: car.laps.length ? Math.min(...car.laps) : null,
              kmh: Math.round(sp * 3.6),
              pos: ahead + 1,
              of: count,
              wrong: car.wrongT > 1.2 && car.finished === null,
              offroad: car.offroad && car.finished === null,
              finished: car.finished,
              ghostGap,
              boost: car.boost > 0 && car.finished === null,
              dots,
            });
          }
        };
        raf = requestAnimationFrame(frame);
      })
      .catch(() => live && setFailed("The 3D engine didn't load. Check your connection and try again."));
    return () => {
      live = false;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      view?.dispose();
    };
  }, [track, slot, laps, ghost, remotes, color]);

  // keyboard
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      const k = e.key.toLowerCase();
      if (k === "escape" && pausable) {
        setPaused((p) => !p);
        e.preventDefault();
        return;
      }
      if (k === "r") {
        reset.current = true;
        return;
      }
      const a = KEYMAP[k];
      if (a) {
        keys.current[a] = true;
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      const a = KEYMAP[e.key.toLowerCase()];
      if (a) keys.current[a] = false;
    };
    const blur = () => {
      keys.current = { ...NO_INPUT };
      touch.current = { ...NO_INPUT };
    };
    const vis = () => document.hidden && pausable && setPaused(true);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [pausable]);

  const pad = (a: keyof Input, icon: ReactNode, label: string) => (
    <button
      type="button"
      className={"arc-rl-pad is-" + a}
      aria-label={label}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        touch.current[a] = true;
      }}
      onPointerUp={() => (touch.current[a] = false)}
      onPointerCancel={() => (touch.current[a] = false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {icon}
    </button>
  );

  if (failed)
    return (
      <div className="arc-stage arc-rl-card">
        <h2 className="arc-rl-title">Can't start the race</h2>
        <p className="sub">{failed}</p>
        <button className="btn pri" onClick={onQuit}>
          Back
        </button>
      </div>
    );

  const countN = Math.ceil(hud.count);
  return (
    <div className="arc-stage arc-rl">
      <div className="arc-rl-play">
        {/* touch controls sit beside the screen (landscape) or under it (portrait), never over the game */}
        <div className="arc-rl-touch is-steer">
          {pad("left", <ChevronLeft />, "Steer left")}
          {pad("right", <ChevronRight />, "Steer right")}
        </div>
        <div className="arc-rl-screen">
          <canvas ref={canvas} className="arc-rl-canvas" tabIndex={0} aria-label={`Race on ${track.def.name}. W or Up to accelerate, S or Down to brake, A and D or the arrows to steer, Space to drift, R to get back on the road.`} />
          <div className="arc-rl-hud" aria-hidden>
            <div className="arc-rl-tl">
              <span className="arc-rl-k">Lap</span>
              <b className="num">
                {hud.lap}
                <small>/{laps}</small>
              </b>
              {hud.of > 1 && (
                <>
                  <span className="arc-rl-k">Pos</span>
                  <b className="num">
                    {hud.pos}
                    <small>/{hud.of}</small>
                  </b>
                </>
              )}
            </div>
            <div className="arc-rl-time num">
              {formatTime(hud.t)}
              {hud.last !== null && (
                <small>
                  last {formatTime(hud.last)}
                  {hud.best !== null && hud.best !== hud.last && <> · best {formatTime(hud.best)}</>}
                </small>
              )}
              {hud.ghostGap !== null && (
                <small className={hud.ghostGap <= 0 ? "ahead" : "behind"}>
                  ghost {hud.ghostGap <= 0 ? "−" : "+"}
                  {Math.abs(hud.ghostGap).toFixed(2)}
                </small>
              )}
            </div>
            <div className={"arc-rl-speed num" + (hud.boost ? " is-boost" : "")}>
              {hud.kmh}
              <small>{hud.boost ? "boost" : "km/h"}</small>
            </div>
            <svg className="arc-rl-map" viewBox="0 0 120 120">
              <path d={map.d} />
              {hud.dots.map((d) => {
                const [x, y] = map.map(d.x, d.z);
                return <circle key={d.key} cx={x} cy={y} r={d.me ? 4 : 3} fill={"#" + d.color.toString(16).padStart(6, "0")} opacity={d.ghost ? 0.5 : 1} stroke={d.me ? "#000" : "none"} />;
              })}
            </svg>
            {hud.count > 0 && <p className="arc-rl-count">{countN}</p>}
            {hud.count === 0 && hud.t < 1200 && hud.finished === null && <p className="arc-rl-count go">GO!</p>}
            {hud.wrong && <p className="arc-rl-warn">Wrong way · press R</p>}
            {!hud.wrong && hud.offroad && <p className="arc-rl-warn soft">Off the road</p>}
            {hud.finished !== null && !after && <p className="arc-rl-count fin">Finish!</p>}
          </div>
          {hud.finished !== null && after && <div className="arc-rl-over">{after}</div>}
          {paused && (
            <div className="arc-rl-over">
              <h3>Paused</h3>
              <div className="arc-rl-row">
                <button className="btn pri" onClick={() => setPaused(false)} autoFocus>
                  Resume
                </button>
                {onRestart && (
                  <button className="btn" onClick={onRestart}>
                    Restart
                  </button>
                )}
                <button className="btn ghost" onClick={onQuit}>
                  Quit
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="arc-rl-touch is-pedals">
          {pad("drift", <Wind />, "Drift")}
          {pad("brake", <ChevronDown />, "Brake")}
          {pad("gas", <ChevronUp />, "Accelerate")}
        </div>
      </div>
      <p className="arc-rl-keys">
        <kbd>W</kbd>/<kbd>↑</kbd> gas · <kbd>S</kbd>/<kbd>↓</kbd> brake · <kbd>A</kbd> <kbd>D</kbd> steer · <kbd>Space</kbd> drift · <kbd>R</kbd> back on the road · blue pads boost
        {pausable && (
          <>
            {" "}
            · <kbd>Esc</kbd> pause
          </>
        )}
      </p>
    </div>
  );
}
