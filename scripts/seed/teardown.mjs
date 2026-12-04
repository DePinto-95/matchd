/**
 * Teardown.
 *
 * The only FK that constrains the order is match_results.submitted_by /
 * counter_submitted_by -> profiles(id), which has NO ON DELETE action.
 * Deleting a profile that submitted a result fails outright, so matches (which
 * cascade match_results away) must go first. Everything else cascades from
 * either matches or profiles.
 *
 * Note on the participant-count trigger: when match_participants rows vanish
 * as a cascade of DELETE FROM matches, the DELETE branch of
 * update_match_player_count runs "UPDATE matches SET ... status='open' WHERE
 * id = OLD.match_id" against a parent row that is already gone in the same
 * command, so it matches zero rows and does nothing. That trigger only
 * matters for a PARTIAL teardown, which is why this never deletes children
 * first.
 */

import { deleteAll, clearAvatars, countAll, mapLimit, ALL_TABLES } from './db.mjs';

export async function teardown(cfg, log) {
  const summary = {};

  // ---- 1. stray pg_cron jobs --------------------------------------------
  // cron.job is not in an exposed schema, so this needs the SECURITY DEFINER
  // wrapper from supabase/seed_helpers.sql.
  const { data: removed, error: cronErr } = await cfg.supabase.rpc('seed_unschedule_match_jobs');
  if (cronErr) {
    log.warn(
      `could not unschedule notify-match-* cron jobs: ${cronErr.message}\n` +
      '    Apply supabase/seed_helpers.sql to this project, or run this in the SQL editor:\n' +
      "      SELECT cron.unschedule(jobname) FROM cron.job WHERE jobname LIKE 'notify-match-%';"
    );
    summary.cronJobs = 'skipped';
  } else {
    log.step(`unscheduled ${removed ?? 0} notify-match-* cron jobs`);
    summary.cronJobs = removed ?? 0;
  }

  // ---- 2. matches (cascades results, teams, participants, ratings) ------
  log.step('deleting matches (cascades results, teams, participants, ratings)');
  await deleteAll(cfg.supabase, 'matches');

  // ---- 3. venues (cascades bookings) ------------------------------------
  log.step('deleting venues (cascades bookings)');
  await deleteAll(cfg.supabase, 'venues');

  // ---- 4. avatar storage objects ----------------------------------------
  // Before the users go, or the folder names (which are the user ids) are
  // lost. Storage objects have no FK to anything and orphan silently.
  log.step('removing avatar storage objects');
  summary.avatarObjects = await clearAvatars(cfg.supabase);

  // ---- 5. auth users (cascades profiles and everything hanging off it) --
  const suffix = `@${cfg.emailDomain}`;
  const targets = [];
  for (let page = 1; ; page++) {
    const { data, error } = await cfg.supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`listUsers: ${error.message}`);
    const users = data?.users ?? [];
    for (const u of users) {
      const email = (u.email ?? '').toLowerCase();
      // The real-email account would otherwise survive every teardown.
      if (email.endsWith(suffix) || (cfg.realEmail && email === cfg.realEmail)) {
        targets.push(u.id);
      }
    }
    if (users.length < 1000) break;
  }

  log.step(`deleting ${targets.length} auth users (cascades profiles, ratings, friendships, notifications, squads, reports)`);
  await mapLimit(
    targets,
    5,
    async (id) => {
      const { error } = await cfg.supabase.auth.admin.deleteUser(id);
      if (error && !/not.?found/i.test(error.message)) {
        throw new Error(`deleteUser ${id}: ${error.message}`);
      }
    },
    { onProgress: (done, total) => log.progress(`  ${done}/${total} users deleted`) }
  );
  summary.authUsers = targets.length;

  // ---- 6. assert empty ---------------------------------------------------
  const counts = await countAll(cfg.supabase, ALL_TABLES);
  const leftover = Object.entries(counts).filter(([, n]) => n > 0);
  if (leftover.length > 0) {
    throw new Error(
      'teardown did not empty the project — a partial teardown followed by a seed is the\n' +
      '  worst possible state, so this is fatal. Rows left behind:\n' +
      leftover.map(([t, n]) => `    ${t}: ${n}`).join('\n') +
      '\n  If these belong to accounts outside ' + suffix + ', they were not seeded by this\n' +
      '  script and you are pointing at the wrong project.'
    );
  }

  summary.counts = counts;
  return summary;
}
