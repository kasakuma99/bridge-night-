import type { MinigameDef } from "../types";
import { SOLO_MAX } from "./logic";

export const PRICE_CHECK: MinigameDef[] = [
  {
    id: "price-check",
    name: "Schätzboss",
    blurb: "Guess what things cost: consoles, gadgets, famous sales and billion-dollar deals. The closer, the more points.",
    // MUST MATCH supabase/migrations/20261129120000_price_check.sql
    boards: [{ id: "price-check-solo", label: "Schätzboss", maxScore: SOLO_MAX, scoreLabel: "points" }],
    load: () => import("./Game"),
  },
];
