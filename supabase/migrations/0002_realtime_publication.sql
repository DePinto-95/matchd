-- =====================================================================
--  0002_realtime_publication.sql  (MD-36)
-- =====================================================================
--
--  Adds every table the app subscribes to into the supabase_realtime
--  publication. Until now this was toggled by hand in the dashboard, and
--  only match_results had been switched on -- so the Realtime server
--  rejected the other channels with "Unable to subscribe to changes with
--  given parameters", and no live update worked except match results.
--
--  Each table here must match a postgres_changes subscription in
--  shared/services/realtimeService.ts:
--
--    matches             subscribeToMatch        UPDATE  id=eq.<match>
--    match_participants  subscribeToMatch        *       match_id=eq.<match>
--    notifications       subscribeToNotifications INSERT user_id=eq.<user>
--    match_results       subscribeToMatchResult  INSERT/UPDATE match_id=eq.<match>
--
--  Realtime cannot filter DELETE events, so a participant leaving does not
--  reach subscribeToMatch through match_participants. It does arrive through
--  matches: update_match_player_count rewrites current_players on DELETE,
--  which is an UPDATE on the subscribed match row.
--
--  Realtime still applies RLS: a subscriber only receives rows its SELECT
--  policy allows, so adding notifications here does not leak anyone's rows.
--
--  Safe to re-run, and safe on a project holding real data: it only adds
--  tables that are missing from the publication and changes no data.
-- =====================================================================

DO $$
DECLARE
  t TEXT;
BEGIN
  -- Supabase creates the publication on every project; this covers a
  -- self-hosted or reset one where it is missing.
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;

  FOREACH t IN ARRAY ARRAY['matches', 'match_participants', 'notifications', 'match_results']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      RAISE NOTICE 'added public.% to supabase_realtime', t;
    END IF;
  END LOOP;
END $$;

-- Verify: should list all four tables.
--   SELECT tablename FROM pg_publication_tables
--   WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
--   ORDER BY tablename;
