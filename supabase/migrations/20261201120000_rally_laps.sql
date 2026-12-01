-- Bridge Rally: a solo leaderboard for each lap count (1, 3 and 5 laps). The 3-lap boards are the ones from
-- 20261130120000_rally.sql ("rally-<track>"); this adds "rally-<track>-1" and "rally-<track>-5".
-- MUST MATCH the boards in src/minigames/rally/index.ts (boardOf() in tracks.ts, maxScore = MAX_MS in logic.ts, lowerIsBetter).
insert into public.minigame_games (game_id, max_score, lower_is_better) values
  ('rally-meadow-1', 600000, true),
  ('rally-meadow-5', 600000, true),
  ('rally-canyon-1', 600000, true),
  ('rally-canyon-5', 600000, true)
on conflict (game_id) do nothing;
