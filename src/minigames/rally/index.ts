import type { MinigameDef } from "../types";
import { LAP_CHOICES, MAX_MS, formatTime } from "./logic";
import { TRACK_DEFS, boardOf } from "./tracks";

export const RALLY: MinigameDef[] = [
  {
    id: "rally",
    name: "Bridge Rally",
    blurb: "Low-poly 3D racing. Set a lap record against your own ghost, or race everyone in the room at once.",
    // MUST MATCH supabase/migrations/20261130120000_rally.sql and 20261201120000_rally_laps.sql
    // (one board per track and lap count, race times in ms, lower wins)
    boards: TRACK_DEFS.flatMap((d) =>
      LAP_CHOICES.map((n) => ({ id: boardOf(d.id, n), label: `${d.name} · ${n} ${n === 1 ? "lap" : "laps"}`, maxScore: MAX_MS, scoreLabel: "", lowerIsBetter: true, format: formatTime })),
    ),
    load: () => import("./Game"),
  },
];
