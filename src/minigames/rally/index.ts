import type { MinigameDef } from "../types";
import { MAX_MS, formatTime } from "./logic";
import { TRACK_DEFS, boardOf } from "./tracks";

export const RALLY: MinigameDef[] = [
  {
    id: "rally",
    name: "Bridge Rally",
    blurb: "Low-poly 3D racing. Set a lap record against your own ghost, or race everyone in the room at once.",
    // MUST MATCH supabase/migrations/20261130120000_rally.sql (one board per track, race times in ms, lower wins)
    boards: TRACK_DEFS.map((d) => ({ id: boardOf(d.id), label: d.name, maxScore: MAX_MS, scoreLabel: "", lowerIsBetter: true, format: formatTime })),
    load: () => import("./Game"),
  },
];
