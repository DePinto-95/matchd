/**
 * Teardown -- remove the seeded data and nothing else.
 *
 * The fixtures share a project with data that must survive, so this never
 * deletes by table. It deletes by id, from seed_registry, and afterwards
 * proves that every pre-existing row is still there.
 *
 * Order is forced by two foreign keys in the schema:
 *
 *   match_results.submitted_by -> profiles(id) has NO on-delete action, so
 *   deleting a profile that submitted a result fails outright. Matches
 *   (which cascade match_results away) therefore go BEFORE users.
 *
 *   matches.creator_id -> profiles(id) is ON DELETE SET NULL, so deleting
 *   the creator would orphan the match rather than remove it. Matches are
 *   deleted explicitly by id for that reason.
 *
 * Everything else cascades from matches, venues or profiles.
 *
 * The collateral-damage case this guards against: if you logged in as a
 * seeded account and joined one of YOUR OWN matches, removing that seeded
 * participant fires update_match_player_count's DELETE branch, which does
 * `SET status = 'open'` unconditionally -- clobbering a real match that was
 * completed or cancelled. Those matches are snapshotted first and restored
 * at the end. The snapshot goes into seed_registry, not memory, so a
 * teardown that dies halfway can still be finished by the next run.
 */

import {
  deleteIn, removeAvatarsForUsers, countAll, mapLimit, chunked, ALL_TABLES, SeedError,
} from './db.mjs';
import {
  getRefs, getPayloads, register, registerPayload, deleteKind,
  clearRegistry, registryExists, registeredCount,
} from './registry.mjs';

/** Statuses the participant-count trigger must not be allowed to overwrite. */
const TERMINAL = new Set(['in_progress', 'completed', 'cancelled']);

/**
 * Rebuild the registry by inference, for a seed that died before it could
 * finish recording itself (--sweep).
 *
 * Seeded accounts are always `<something>@${SEED_EMAIL_DOMAIN}` plus the one
 * real-email account, so the users are always recoverable. Their venues and
 * matches follow from ownership.
 *
 * The one thing inference cannot reach is the deliberate `creator_id = NULL`
 * fixture, which has no owner to trace. Those are reported, not deleted:
 * guessing from a title pattern could match a match you created yourself.
 */
export async function sweepRegistry(cfg, log) {
  const sb = cfg.supabase;
  const suffix = `@${cfg.emailDomain}`;

  const found = [];
  for (let page = 1; ; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new SeedError(`listUsers: ${error.message}`);
    const users = data?.users ?? [];
    for (const u of users) {
      const email = (u.email ?? '').toLowerCase();
      if (email.endsWith(suffix) || (cfg.realEmail && email === cfg.realEmail)) found.push(u.id);
    }
    if (users.length < 1000) break;
  }

  const knownUsers = new Set(await getRefs(sb, 'auth_user'));
  const newUsers = found.filter((id) => !knownUsers.has(id));
  await register(sb, 'auth_user', newUsers);
  log.step(`found ${found.length} accounts by email domain (${newUsers.length} were unregistered)`);

  const allUsers = [...new Set([...knownUsers, ...found])];

  // Venues and matches belonging to those accounts.
  for (const [table, column, kind] of [['venues', 'owner_id', 'venue'], ['matches', 'creator_id', 'match']]) {
    const known = new Set(await getRefs(sb, kind));
    const ids = [];
    for (const batch of chunked(allUsers, 50)) {
      const { data, error } = await sb.from(table).select('id').in(column, batch);
      if (error) throw new SeedError(`sweeping ${table}: ${error.message}`);
      for (const row of data ?? []) if (!known.has(row.id)) ids.push(row.id);
    }
    await register(sb, kind, ids);
    log.step(`registered ${ids.length} unregistered ${table}`);
  }

  // Ownerless matches cannot be inferred. Surface them rather than guess.
  const { data: orphans, error: orphanErr } = await sb
    .from('matches')
    .select('id, title')
    .is('creator_id', null);
  if (orphanErr) throw new SeedError(`scanning ownerless matches: ${orphanErr.message}`);
  const knownMatches = new Set(await getRefs(sb, 'match'));
  const unknown = (orphans ?? []).filter((m) => !knownMatches.has(m.id));
  if (unknown.length > 0) {
    log.warn(
      `${unknown.length} match(es) have no creator and are not in the registry, so\n` +
      '    they cannot be attributed. Check these by hand and delete any that are\n' +
      '    seeded fixtures:\n' +
      unknown.map((m) => `      ${m.id}  ${m.title}`).join('\n')
    );
  }
}

export async function teardown(cfg, log) {
  const summary = {};
  const sb = cfg.supabase;

  if (!(await registryExists(sb))) {
    throw new SeedError(
      'the seed_registry table does not exist, so there is no record of what was\n' +
      '  seeded. Apply supabase/seed_registry.sql. If data was seeded before the\n' +
      '  registry existed, see the "Recovering without a registry" section of\n' +
      '  scripts/FIXTURES.md -- do NOT delete by table.'
    );
  }

  if ((await registeredCount(sb)) === 0) {
    log.step('seed_registry is empty — nothing seeded, nothing to remove');
    return { ...summary, empty: true };
  }

  const matchIds = await getRefs(sb, 'match');
  const venueIds = await getRefs(sb, 'venue');
  const userIds = await getRefs(sb, 'auth_user');
  const baselineRows = await getPayloads(sb, 'baseline');
  const baseline = baselineRows.at(-1)?.payload?.counts ?? null;

  log.step(`registry holds ${userIds.length} users, ${matchIds.length} matches, ${venueIds.length} venues`);

  // ---- 1. snapshot foreign matches a seeded user joined ------------------
  // Must happen before the users go, and is recorded so a crash is recoverable.
  if ((await getPayloads(sb, 'foreign_match_state')).length === 0) {
    const seededMatches = new Set(matchIds);
    const foreign = new Set();

    for (const batch of chunked(userIds, 50)) {
      const { data, error } = await sb
        .from('match_participants')
        .select('match_id')
        .in('player_id', batch);
      if (error) throw new SeedError(`scanning participants: ${error.message}`);
      for (const row of data ?? []) {
        if (row.match_id && !seededMatches.has(row.match_id)) foreign.add(row.match_id);
      }
    }

    if (foreign.size > 0) {
      log.warn(
        `${foreign.size} match(es) that this seeder did NOT create have seeded\n` +
        '    participants on them. Their status will be snapshotted and restored.'
      );
      for (const batch of chunked([...foreign], 100)) {
        const { data, error } = await sb
          .from('matches')
          .select('id, status, current_players, max_players')
          .in('id', batch);
        if (error) throw new SeedError(`snapshotting foreign matches: ${error.message}`);
        for (const m of data ?? []) {
          await registerPayload(sb, 'foreign_match_state', m.id, {
            status: m.status,
            current_players: m.current_players,
            max_players: m.max_players,
          });
        }
      }
    }
    summary.foreignMatches = foreign.size;
  } else {
    log.step('resuming an interrupted teardown — foreign-match snapshot already taken');
  }

  // ---- 2. result rows on foreign matches submitted by a seeded user ------
  // match_results.submitted_by is NOT NULL with no on-delete action, so such
  // a row blocks deleting the seeded user. The row has to go; say which.
  const foreignResultIds = [];
  for (const batch of chunked(userIds, 50)) {
    for (const col of ['submitted_by', 'counter_submitted_by']) {
      const { data, error } = await sb
        .from('match_results')
        .select('id, match_id')
        .in(col, batch);
      if (error) throw new SeedError(`scanning match_results.${col}: ${error.message}`);
      for (const row of data ?? []) {
        if (!matchIds.includes(row.match_id)) foreignResultIds.push(row.id);
      }
    }
  }
  const uniqueForeignResults = [...new Set(foreignResultIds)];
  if (uniqueForeignResults.length > 0) {
    log.warn(
      `${uniqueForeignResults.length} match_result row(s) on matches this seeder did not\n` +
      '    create were submitted by a seeded account. They must be deleted for the\n' +
      '    accounts to be removable (submitted_by is NOT NULL with no ON DELETE).'
    );
    await deleteIn(sb, 'match_results', uniqueForeignResults);
  }
  summary.foreignResults = uniqueForeignResults.length;

  // ---- 3. per-match cron jobs for seeded matches only --------------------
  let cronRemoved = 0;
  let cronFailed = null;
  for (const batch of chunked(matchIds, 500)) {
    const { data, error } = await sb.rpc('seed_unschedule_match_jobs', { p_match_ids: batch });
    if (error) { cronFailed = error.message; break; }
    cronRemoved += data ?? 0;
  }
  if (cronFailed) {
    log.warn(
      `could not unschedule notify-match-* cron jobs: ${cronFailed}\n` +
      '    Apply supabase/seed_registry.sql, or remove them by hand in the SQL editor.\n' +
      '    Left alone they fire yearly against matches that no longer exist.'
    );
    summary.cronJobs = 'skipped';
  } else {
    log.step(`unscheduled ${cronRemoved} notify-match-* cron job(s) for seeded matches`);
    summary.cronJobs = cronRemoved;
  }

  // ---- 4. matches (cascades results, teams, participants, ratings) ------
  log.step(`deleting ${matchIds.length} matches (cascades results, teams, participants, ratings)`);
  summary.matches = await deleteIn(sb, 'matches', matchIds, {
    onProgress: (d, t) => log.progress(`  ${d}/${t} matches deleted`),
  });

  // ---- 5. venues (cascades bookings) ------------------------------------
  log.step(`deleting ${venueIds.length} venues (cascades bookings)`);
  summary.venues = await deleteIn(sb, 'venues', venueIds);

  // ---- 6. avatar objects for seeded users only --------------------------
  log.step('removing avatar storage objects for seeded users');
  summary.avatarObjects = await removeAvatarsForUsers(sb, userIds, {
    onProgress: (d, t) => { if (d % 25 === 0 || d === t) log.progress(`  ${d}/${t} folders checked`); },
  });

  // ---- 7. auth users (cascades profiles and everything hanging off it) --
  log.step(`deleting ${userIds.length} auth users (cascades profiles, ratings, friendships, notifications, squads, reports)`);
  await mapLimit(
    userIds,
    5,
    async (id) => {
      const { error } = await sb.auth.admin.deleteUser(id);
      if (error && !/not.?found/i.test(error.message)) {
        throw new SeedError(`deleteUser ${id}: ${error.message}`);
      }
    },
    { onProgress: (done, total) => log.progress(`  ${done}/${total} users deleted`) }
  );
  summary.authUsers = userIds.length;

  // ---- 8. restore the foreign matches the trigger clobbered -------------
  const snapshots = await getPayloads(sb, 'foreign_match_state');
  let restored = 0;
  for (const row of snapshots) {
    const { data: live, error } = await sb
      .from('matches')
      .select('current_players, max_players, status')
      .eq('id', row.ref)
      .maybeSingle();
    if (error) throw new SeedError(`reading foreign match ${row.ref}: ${error.message}`);
    if (!live) continue; // deleted by its owner meanwhile

    // current_players was decremented correctly by the trigger; only status
    // was forced to 'open'. A match that really was open or full is now
    // whichever its occupancy says; a terminal status must be put back.
    const want = TERMINAL.has(row.payload.status)
      ? row.payload.status
      : (live.current_players >= live.max_players ? 'full' : 'open');

    if (live.status !== want) {
      const { error: upErr } = await sb.from('matches').update({ status: want }).eq('id', row.ref);
      if (upErr) throw new SeedError(`restoring match ${row.ref}: ${upErr.message}`);
      restored += 1;
    }
  }
  if (restored > 0) log.step(`restored status on ${restored} of your own match(es)`);
  summary.restoredMatches = restored;
  await deleteKind(sb, 'foreign_match_state');

  // ---- 9. put the nightly cron jobs back --------------------------------
  const { data: resumed, error: resumeErr } = await sb.rpc('seed_resume_nightly_jobs');
  if (resumeErr) {
    log.warn(
      `could not restore the nightly cron jobs: ${resumeErr.message}\n` +
      '    Re-apply supabase/auto_resolve_results.sql and supabase/match_confirmation.sql,\n' +
      '    or re-create them from the cron_backup rows in seed_registry.'
    );
    summary.nightlyJobs = 'NOT RESTORED';
  } else {
    log.step(`restored ${resumed ?? 0} nightly cron job(s)`);
    summary.nightlyJobs = resumed ?? 0;
  }

  // ---- 10. prove nothing of yours went missing --------------------------
  const after = await countAll(sb, ALL_TABLES);
  summary.counts = after;

  if (baseline) {
    const lost = Object.entries(baseline)
      .filter(([table, n]) => (after[table] ?? 0) < n)
      .map(([table, n]) => `    ${table}: ${n} before seeding, ${after[table]} now`);

    if (lost.length > 0) {
      throw new SeedError(
        'teardown removed rows that existed BEFORE seeding. This should be\n' +
        '  impossible — every delete was by id from seed_registry. Do not re-run;\n' +
        '  the registry is still intact and is the record of what was touched.\n' +
        lost.join('\n')
      );
    }
    summary.baselineOk = true;

    const surplus = Object.entries(after)
      .filter(([table, n]) => n > (baseline[table] ?? 0))
      .map(([table, n]) => `${table} +${n - (baseline[table] ?? 0)}`);
    if (surplus.length > 0) {
      log.step(`rows added since seeding and kept: ${surplus.join(', ')}`);
    }
  } else {
    log.warn('no baseline was recorded, so "nothing of yours was lost" could not be verified.');
  }

  // ---- 11. the registry goes last ---------------------------------------
  // While any seeded row might still exist, this table is the only record of
  // what to remove. Clearing it earlier would strand data permanently.
  await clearRegistry(sb);
  log.step('seed_registry cleared');

  return summary;
}
