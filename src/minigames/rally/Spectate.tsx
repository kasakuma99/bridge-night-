/* Speedington City Hot Seat: watching the driver. Draws their car with the same chase camera as when you drive,
   from the positions the host sends (a few times a second), shown a moment late and smoothed. */
import { useEffect, useRef, useState } from "react";
import { Fuel } from "lucide-react";
import { angleDiff, formatTime, type Track } from "./logic";
import type { HsPub } from "./hotseatLogic";
import type { RallyView } from "./scene";

/** Shown this far in the past, so there is a position on each side to blend between. */
const DELAY_MS = 300;

interface Props {
  track: Track;
  car: HsPub | null;
  name: string;
  color: number;
  /** Full tank, ms. */
  tank: number;
  beat: { ms: number; name: string } | null;
}

export function Spectate({ track, car, name, color, tank, beat }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const buf = useRef<{ t: number; p: HsPub }[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [hud, setHud] = useState({ ms: 0, fuel: 1, kmh: 0, drift: false });
  const colorRef = useRef(color);
  colorRef.current = color;

  // every new position, with when it came
  useEffect(() => {
    if (!car) return;
    const b = buf.current;
    const last = b[b.length - 1];
    if (last && last.p.every((v, i) => v === car[i])) return;
    // a new run: start over from here
    if (last && car[6] !== last.p[6]) b.length = 0;
    b.push({ t: performance.now(), p: car });
    if (b.length > 16) b.shift();
  }, [car]);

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
        let last = performance.now();
        let hudAt = 0;
        let run = -1;
        const sample = (at: number): HsPub | null => {
          const b = buf.current;
          if (!b.length) return null;
          if (at <= b[0].t) return b[0].p;
          for (let i = b.length - 1; i > 0; i--) {
            const a = b[i - 1];
            const c = b[i];
            if (at >= a.t && at <= c.t) {
              const u = (at - a.t) / (c.t - a.t || 1);
              return [a.p[0] + (c.p[0] - a.p[0]) * u, a.p[1] + (c.p[1] - a.p[1]) * u, a.p[2] + angleDiff(c.p[2], a.p[2]) * u, a.p[3] + (c.p[3] - a.p[3]) * u, a.p[4] + (c.p[4] - a.p[4]) * u, c.p[5], c.p[6]];
            }
          }
          return b[b.length - 1].p;
        };
        const frame = (now: number) => {
          raf = requestAnimationFrame(frame);
          const dt = Math.min(0.05, (now - last) / 1000);
          last = now;
          const p = sample(now - DELAY_MS);
          const q = sample(now - DELAY_MS - 100);
          // no car yet: the start line
          const x = p ? p[0] : track.xs[track.start];
          const z = p ? p[1] : track.zs[track.start];
          const h = p ? p[2] : Math.atan2(track.tx[track.start], track.tz[track.start]);
          if (p && p[6] !== run) {
            run = p[6];
            v.reset();
          }
          const vx = p && q ? (p[0] - q[0]) * 10 : 0;
          const vz = p && q ? (p[1] - q[1]) * 10 : 0;
          const sp = Math.hypot(vx, vz);
          v.render({ key: "driver", x, z, h, color: colorRef.current, speed: sp, vh: sp > 1 ? Math.atan2(vx, vz) : h, drift: !!p?.[5] }, [], dt);
          if (now - hudAt > 100) {
            hudAt = now;
            setHud({ ms: p ? Math.max(0, p[3]) : 0, fuel: p && tank > 0 ? Math.max(0, p[4]) / tank : 1, kmh: Math.round(sp * 3.6), drift: !!p?.[5] });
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
  }, [track, tank]);

  if (failed) return <p className="arc-rl-warnline">{failed}</p>;
  return (
    <div className="arc-rl-screen">
      <canvas ref={canvas} className="arc-rl-canvas" aria-label={`${name} is driving ${track.def.name}`} />
      <div className="arc-rl-hud" aria-hidden>
        <div className="arc-rl-tl">
          <span className="arc-rl-k">Driving</span>
          <b style={{ color: "#" + color.toString(16).padStart(6, "0") }}>{name}</b>
        </div>
        <div className="arc-rl-time num">
          {formatTime(hud.ms)}
          {beat && (
            <small className="arc-rl-beat">
              beat {formatTime(beat.ms)} · {beat.name}
            </small>
          )}
        </div>
        <div className={"arc-rl-speed num" + (hud.drift ? " is-drift" : "")}>
          {hud.kmh}
          <small>{hud.drift ? "drift" : "km/h"}</small>
        </div>
        <div className={"arc-rl-fuel" + (hud.fuel <= 0 ? " is-empty" : hud.fuel < 0.2 ? " is-low" : "")}>
          <Fuel aria-hidden />
          <span className="arc-rl-fuelbar">
            <span style={{ width: `${Math.round(hud.fuel * 100)}%` }} />
          </span>
          <small>{hud.fuel <= 0 ? "out of fuel · last chance" : "fuel"}</small>
        </div>
      </div>
    </div>
  );
}
