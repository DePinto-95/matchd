-- =====================================================================
--  seed_registry.sql
--
--  Makes seeded test data removable on demand from a project that ALSO
--  holds data you want to keep.
-- =====================================================================
--
--  The seeder writes into the same project the app normally uses, so
--  teardown can no longer be "delete everything". It has to delete
--  exactly what it created and nothing else. That means the seeder must
--  write down what it created, in the database, where a later session
--  can find it with nothing but the service_role key.
--
--  Three roots are enough to reach every seeded row, because
--  0000_baseline_schema.sql cascades profiles into 12 of the 14 tables:
--
--    auth_user  -> profiles -> player_ratings, venues, squads,
--                  squad_members, friendships, match_ratings,
--                  notifications, user_reports, match_participants
--    match      -> match_teams, match_participants, match_results,
--                  match_ratings
--    venue      -> bookings
--
--  Matches need their own root because matches.creator_id is
--  ON DELETE SET NULL, not CASCADE: deleting the seeded creator would
--  orphan the match rather than remove it. Venues are recorded for the
--  same defensive reason even though owner_id does cascade.
--
--  Apply once, to the project named in scripts/seed/config.mjs.
--  Safe on a project with live data: it adds one table and three
--  functions and modifies nothing that already exists.
-- =====================================================================


-- ============================================================
--  seed_registry
--
--  RLS is enabled with NO policies, so anon and authenticated cannot
--  see or touch it. service_role bypasses RLS, which is the only role
--  the seeder uses.
--
--  kind:
--    auth_user            ref = auth.users.id       (delete root)
--    match                ref = matches.id          (delete root)
--    venue                ref = venues.id           (delete root)
--    avatar_path          ref = storage object name (no FK, orphans silently)
--    baseline             payload = row counts before seeding
--    foreign_match_state  ref = a NON-seeded match id whose status and
--                         current_players must be restored after teardown,
--                         because removing a seeded participant from it
--                         fires update_match_player_count's DELETE branch,
--                         which forces status='open' unconditionally
--    cron_backup          payload = a nightly pg_cron job paused for the
--                         duration of the seed, to be restored on teardown
-- ============================================================

CREATE TABLE IF NOT EXISTS seed_registry (
  id         BIGSERIAL PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN (
               'auth_user', 'match', 'venue', 'avatar_path',
               'baseline', 'foreign_match_state', 'cron_backup'
             )),
  ref        TEXT,
  payload    JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS seed_registry_kind_idx ON seed_registry(kind);

ALTER TABLE seed_registry ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE seed_registry IS
  'Every row scripts/seed created, so it can be removed without touching anything else. See scripts/FIXTURES.md.';


-- ============================================================
--  seed_unschedule_match_jobs(p_match_ids)
--
--  schedule_match_completion_notification() (AFTER INSERT on matches,
--  from match_confirmation.sql) creates one pg_cron job per
--  future-dated match, named 'notify-match-<match uuid>'. The cron
--  expression it builds is "minute hour day month *", which REPEATS
--  YEARLY unless notify_match_completion() runs and self-unschedules
--  it. Teardown deletes the match rows out from under those jobs, so
--  they must be removed explicitly or they fire forever against
--  matches that no longer exist.
--
--  TAKES AN EXPLICIT ID LIST ON PURPOSE. An earlier version matched
--  'notify-match-%', which in a shared project would also unschedule
--  the jobs belonging to your own real matches.
--
--  cron.unschedule() takes an exact name, not a pattern, so this loops.
--  Each call is individually exception-wrapped the way the shipped
--  triggers do it: a job that vanished between the SELECT and the
--  unschedule must not abort the rest.
-- ============================================================

-- An earlier revision of this file shipped a zero-argument version that
-- matched 'notify-match-%'. Remove it so it cannot be called by mistake.
DROP FUNCTION IF EXISTS seed_unschedule_match_jobs();

CREATE OR REPLACE FUNCTION seed_unschedule_match_jobs(p_match_ids UUID[])
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $fn$
DECLARE
  v_name    TEXT;
  v_removed INT := 0;
BEGIN
  IF p_match_ids IS NULL OR array_length(p_match_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_name IN
    SELECT j.jobname
    FROM cron.job j
    WHERE j.jobname IN (
      SELECT 'notify-match-' || t.m::TEXT FROM unnest(p_match_ids) AS t(m)
    )
  LOOP
    BEGIN
      PERFORM cron.unschedule(v_name);
      v_removed := v_removed + 1;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;

  RETURN v_removed;
END;
$fn$;

COMMENT ON FUNCTION seed_unschedule_match_jobs(UUID[]) IS
  'Removes the notify-match-<uuid> pg_cron jobs for the given seeded matches only. Called by scripts/seed teardown.';


-- ============================================================
--  seed_pause_nightly_jobs() / seed_resume_nightly_jobs()
--
--  Two nightly jobs actively rewrite seeded fixtures:
--
--    auto-resolve-stale-results   flips submitted/disputed results older
--                                 than 7 days to confirmed, which fires
--                                 the Elo trigger and overwrites the
--                                 calibrated ratings
--    cleanup-unconfirmed-matches  cancels stale open matches
--
--  On a dedicated test project you would simply unschedule them. Here
--  they belong to the project you also use normally, so they are backed
--  up into seed_registry, unscheduled for the life of the seed, and
--  restored verbatim by teardown.
-- ============================================================

CREATE OR REPLACE FUNCTION seed_pause_nightly_jobs()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $fn$
DECLARE
  v_job    RECORD;
  v_paused INT := 0;
BEGIN
  FOR v_job IN
    SELECT j.jobname, j.schedule, j.command
    FROM cron.job j
    WHERE j.jobname IN ('auto-resolve-stale-results', 'cleanup-unconfirmed-matches')
  LOOP
    BEGIN
      INSERT INTO seed_registry (kind, ref, payload)
      VALUES (
        'cron_backup',
        v_job.jobname,
        jsonb_build_object('schedule', v_job.schedule, 'command', v_job.command)
      );
      PERFORM cron.unschedule(v_job.jobname);
      v_paused := v_paused + 1;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;

  RETURN v_paused;
END;
$fn$;

CREATE OR REPLACE FUNCTION seed_resume_nightly_jobs()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $fn$
DECLARE
  v_row     RECORD;
  v_resumed INT := 0;
BEGIN
  FOR v_row IN
    SELECT r.id, r.ref, r.payload
    FROM seed_registry r
    WHERE r.kind = 'cron_backup'
  LOOP
    BEGIN
      PERFORM cron.schedule(
        v_row.ref,
        v_row.payload ->> 'schedule',
        v_row.payload ->> 'command'
      );
      -- Only once it is really back. A backup row discarded after a failed
      -- re-schedule would leave the job gone with no record of its definition.
      DELETE FROM seed_registry WHERE id = v_row.id;
      v_resumed := v_resumed + 1;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;

  RETURN v_resumed;
END;
$fn$;

COMMENT ON FUNCTION seed_pause_nightly_jobs() IS
  'Backs up and unschedules the two nightly jobs so they cannot rewrite seeded fixtures. Reversed by seed_resume_nightly_jobs().';
COMMENT ON FUNCTION seed_resume_nightly_jobs() IS
  'Re-creates the nightly jobs from their seed_registry backup and clears it.';


-- ============================================================
--  Verify
-- ============================================================
--  SELECT kind, COUNT(*) FROM seed_registry GROUP BY kind ORDER BY kind;
--  SELECT jobname, schedule FROM cron.job ORDER BY jobname;
--
--  An empty seed_registry means no seeded data is present. If it has
--  rows, `npm run seed:down` removes exactly those and restores the
--  nightly jobs.
-- ============================================================
