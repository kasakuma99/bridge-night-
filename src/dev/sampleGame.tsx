import { useEffect, useRef } from "react";
import { useData } from "../data/context";
import { SAMPLE_LIVE_KEY } from "../data/store";
import { nextFeed } from "../lib/live";
import type { LiveFeed } from "../lib/types";
import { Sim } from "./sim";

/*
 * Development only (Layout.tsx, `npm run dev:sample`): never part of the production build.
 * After "Load sample games" on the Players page, keeps a fake live game running so the Live page has something to
 * show. It plays the teams on the Teams page, starts about 9 minutes in and runs in real time, through the same code
 * as a real game, and ends at 25 minutes (then it is saved like a real game). It also stops when the local data is
 * reset, or when the "Simulated game" panel on the Live page starts another game.
 */

const on = () => {
  try {
    return localStorage.getItem(SAMPLE_LIVE_KEY) === "1";
  } catch {
    return false;
  }
};

export function SampleGame() {
  const { data, store, active } = useData();
  const latest = useRef(data);
  latest.current = data;
  const want = on() && !!data.matches.length;

  useEffect(() => {
    if (!want) return;
    const d = latest.current;
    const name = (id: string) => d.players.find((p) => p.id === id)?.name ?? id;
    const blue = d.live?.blue.length ? d.live.blue : active.slice(0, 3).map((p) => p.id);
    const red = d.live?.red.length ? d.live.red : active.slice(3, 6).map((p) => p.id);
    if (!blue.length || !red.length) return;
    const ids = new Map([...blue, ...red].map((id) => [`${name(id)}#SIM`, id]));
    const sim = new Sim({ blue: blue.map((id) => `${name(id)}#SIM`), red: red.map((id) => `${name(id)}#SIM`), seed: 4242 });
    let feed: LiveFeed | null = null;
    const push = async () => {
      feed = nextFeed(feed, sim.reading(Date.now()));
      await store.setFeed(feed && { ...feed, players: feed.players.map((p) => ({ ...p, playerId: ids.get(p.riotId ?? "") })) });
    };
    let stop = false;
    void (async () => {
      await push(); // champ select
      sim.start();
      for (let t = 0; t < 540; t += 5) sim.step(5); // about 9 minutes in
      await push();
    })();
    const t = setInterval(() => {
      const f = latest.current.feed;
      // Someone else's game (the Simulated game panel), or the local data was reset: stop.
      if (stop || !on() || (f && feed && f.gameId !== feed.gameId)) return clearInterval(t);
      sim.step(1);
      if (sim.clock >= 25 * 60) {
        // The game ends like a real one: Recently Ended on the Live page, then saved in Past games.
        sim.finish("nexus", Math.random() < 0.5 ? 100 : 200);
        sim.history = true;
        clearInterval(t);
        try {
          localStorage.removeItem(SAMPLE_LIVE_KEY);
        } catch {
          /* storage blocked */
        }
      }
      void push();
    }, 1000);
    return () => {
      stop = true;
      clearInterval(t);
    };
    // Runs once per "Load sample games" (the flag) and survives page changes, not a reload (which starts it again).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, store]);

  return null;
}
