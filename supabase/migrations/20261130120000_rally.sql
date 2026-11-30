-- Bridge Rally (3D racing): one solo leaderboard per track. Scores are race times in milliseconds (3 laps), lower wins.
-- MUST MATCH the boards in src/minigames/rally/index.ts (ids "rally-<track>", maxScore = MAX_MS in logic.ts, lowerIsBetter).
insert into public.minigame_games (game_id, max_score, lower_is_better) values
  ('rally-meadow', 600000, true),
  ('rally-canyon', 600000, true)
on conflict (game_id) do nothing;
