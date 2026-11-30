-- Schätzboss (guess the price, folder price-check): its solo leaderboard.
-- MUST MATCH the board in src/minigames/price-check/index.ts (id, maxScore = SOLO_MAX in logic.ts, lowerIsBetter).
insert into public.minigame_games (game_id, max_score, lower_is_better) values
  ('price-check-solo', 10000, false)
on conflict (game_id) do nothing;
