-- =====================================================================
--  seed_helpers.sql
--
--  APPLY TO THE TEST PROJECT ONLY. NEVER TO THE LIVE PROJECT.
-- =====================================================================
--
--  The seeder (scripts/seed/) does all of its work over PostgREST, which
--  can only reach .from() and .rpc(). One job needs real SQL: pg_cron's
--  cron.job table is not in an exposed schema, so the seeder cannot
--  unschedule the per-match notification jobs it creates. Hence this one
--  SECURITY DEFINER wrapper.
--
--  Everything else in teardown is done from JavaScript, where each step
--  can be asserted and reported.
--
--  Apply AFTER schema_full.sql.
-- =====================================================================


-- ============================================================
--  seed_unschedule_match_jobs()
--
--  schedule_match_completion_notification() (an AFTER INSERT trigger
--  on matches, defined in match_confirmation.sql) creates one pg_cron
--  job per future-dated match, named 'notify-match-<match uuid>'.
--
--  The cron expression it builds is "minute hour day month *", which
--  REPEATS YEARLY unless notify_match_completion() runs and
--  self-unschedules it. Seed teardown deletes the match rows out from
--  under those jobs, so they must be removed explicitly or they
--  accumulate across every reseed and fire against missing matches.
--
--  cron.unschedule() takes an exact job name, not a pattern, so this
--  loops. Each call is individually exception-wrapped, the same way the
--  shipped triggers do it: a job that vanished between the SELECT and
--  the unschedule must not abort the rest.
--
--  Returns the number of jobs actually unscheduled.
-- ============================================================

CREATE OR REPLACE FUNCTION seed_unschedule_match_jobs()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE
  v_job     RECORD;
  v_removed INT := 0;
BEGIN
  FOR v_job IN
    SELECT jobname FROM cron.job WHERE jobname LIKE 'notify-match-%'
  LOOP
    BEGIN
      PERFORM cron.unschedule(v_job.jobname);
      v_removed := v_removed + 1;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;

  RETURN v_removed;
END;
$$;

COMMENT ON FUNCTION seed_unschedule_match_jobs() IS
  'Test-project helper: removes every notify-match-<uuid> pg_cron job. Called by scripts/seed teardown.';


-- ============================================================
--  Verify
-- ============================================================
--  SELECT seed_unschedule_match_jobs();
--  SELECT jobname, schedule FROM cron.job ORDER BY jobname;
--
--  On a freshly bootstrapped test project the only jobs that should
--  remain are the two nightly ones -- and on a test project you want
--  those gone too, because they rewrite seeded fixtures overnight:
--
--      SELECT cron.unschedule('auto-resolve-stale-results');
--      SELECT cron.unschedule('cleanup-unconfirmed-matches');
-- ============================================================
