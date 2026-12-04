#!/usr/bin/env node
/**
 * MatchD test-data seeder.
 *
 *   npm run seed                  seed the target project
 *   npm run seed -- --reset       remove the existing seed, then seed again
 *   npm run seed:down             remove the seeded data, leave everything else
 *   npm run seed:status           report what is currently seeded (read-only)
 *   npm run seed -- --dry-run     run the safety gates and print the plan only
 *
 * Flags:
 *   --reset              tear the existing seed down first
 *   --teardown-only      tear down and stop (needs --force)
 *   --force              required by --teardown-only
 *   --status             print the registry summary and exit, writing nothing
 *   --sweep              rebuild the registry from email domain before tearing
 *                        down, for a seed that crashed mid-run (needs --force)
 *   --include-breakers   also seed the fixtures that are EXPECTED TO BREAK
 *   --dry-run            gates + plan, no writes
 *
 * THE FIXTURES SHARE A PROJECT WITH DATA THAT MUST SURVIVE. Nothing here
 * deletes by table; every removal is by id, from the seed_registry table.
 * This is also the one place in the repo allowed to hold a service_role key,
 * which bypasses every RLS policy -- read scripts/seed/config.mjs before
 * changing anything about how the target project is chosen.
 */

import { loadConfig, assertTarget, saveBaseline, GateError, SEED_TARGET_REF } from './seed/config.mjs';
import { teardown, sweepRegistry } from './seed/teardown.mjs';
import { buildUsers, buildVenues, buildSocial, buildMatches } from './seed/build-world.mjs';
import {
  buildResults, buildReviews, finaliseMatches, calibrateRatings,
  buildBookings, buildNotifications,
} from './seed/build-history.mjs';
import { countAll, ALL_TABLES, SeedError } from './seed/db.mjs';
import { summary as registrySummary, registeredCount } from './seed/registry.mjs';
import {
  CAST, SCENARIOS, CALIBRATION, FILLER, FILLER_PLAYERS, VENUES,
  Status, Sport, MATCHES_TO_UNLOCK_RATING,
} from './seed/plan.mjs';

// --- CLI --------------------------------------------------------------------

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);

const opts = {
  reset: has('--reset'),
  teardownOnly: has('--teardown-only'),
  force: has('--force'),
  status: has('--status'),
  sweep: has('--sweep'),
  includeBreakers: has('--include-breakers'),
  dryRun: has('--dry-run'),
};

const KNOWN = /^--(reset|teardown-only|force|status|sweep|include-breakers|dry-run)$/;
const unknown = argv.filter((a) => !KNOWN.test(a));
if (unknown.length) {
  console.error(`Unknown argument(s): ${unknown.join(' ')}`);
  process.exit(1);
}

// --- logging ----------------------------------------------------------------

const t0 = Date.now();
const since = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

const log = {
  phase: (n, name) => console.log(`\n── ${n} ${name} ${'─'.repeat(Math.max(0, 54 - name.length))} ${since()}`),
  step: (m) => console.log(`   ${m}`),
  progress: (m) => console.log(`   ${m}`),
  warn: (m) => console.warn(`   ! ${m}`),
  ok: (m) => console.log(`   ✓ ${m}`),
};

// --- main -------------------------------------------------------------------

async function main() {
  const cfg = loadConfig();

  console.log(`
MatchD seeder
  target project   ${cfg.targetRef}  (the only ref config.mjs allows)
  email domain     @${cfg.emailDomain}
  shared password  ${cfg.password}
  real-email acct  ${cfg.realEmail ?? '(none — password reset will not be testable)'}
  breakers         ${opts.includeBreakers ? 'INCLUDED' : 'excluded (pass --include-breakers)'}`);

  for (const w of cfg.warnings) log.warn(w);

  // ---- read-only status --------------------------------------------------
  if (opts.status) {
    const counts = await registrySummary(cfg.supabase);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    console.log(`
Seed registry
${Object.entries(counts).map(([k, n]) => `  ${k.padEnd(22)} ${n}`).join('\n')}

${total === 0
  ? 'Nothing is seeded. `npm run seed` will add the fixtures.'
  : 'Seeded data IS present. `npm run seed:down` removes exactly these rows\n' +
    'and restores the two nightly cron jobs. Nothing else is touched.'}
`);
    return;
  }

  const removing = opts.reset || opts.teardownOnly;

  log.phase('0', 'preflight');
  const preflight = await assertTarget(cfg, { expectExistingSeed: removing });
  const { registered } = preflight;
  let baseline = preflight.baseline;
  log.ok(`gates passed — target holds ${baseline.profiles} profiles, ${baseline.matches} matches`);
  if (registered > 0) log.step(`${registered} registry rows from a previous seed`);

  const plannedMatches =
    SCENARIOS.filter((s) => !s.breaker || opts.includeBreakers).length +
    FILLER.upcoming + FILLER.past + FILLER.cronCanaries;

  if (opts.dryRun) {
    console.log(`
Dry run — nothing was written.

  would create  ${CAST.length} named accounts + ${FILLER_PLAYERS} filler players
                ${VENUES.filter((v) => !v.breaker || opts.includeBreakers).length} venues
                ~${plannedMatches} matches (plus played-count top-ups)
                ${CALIBRATION.length} calibrated ratings

  all of it recorded in seed_registry, removable with \`npm run seed:down\`
`);
    return;
  }

  // ---- teardown ----------------------------------------------------------
  if (removing) {
    if (opts.teardownOnly && !opts.force) {
      throw new GateError('--teardown-only requires --force. It deletes every seeded row.');
    }
    if (opts.sweep) {
      if (!opts.force) {
        throw new GateError('--sweep requires --force. It infers what to delete rather than reading it.');
      }
      log.phase('1a', 'sweep (rebuild registry from email domain)');
      await sweepRegistry(cfg, log);
    }
    log.phase('1', 'teardown');
    const summary = await teardown(cfg, log);
    if (summary.empty) {
      console.log(`\nNothing was seeded. Project untouched.\n`);
      if (opts.teardownOnly) return;
    } else {
      log.ok(
        `removed ${summary.authUsers} users, ${summary.matches} matches, ` +
        `${summary.venues} venues, ${summary.avatarObjects} avatar objects`
      );
      if (opts.teardownOnly) {
        console.log(`
Teardown complete in ${since()}.
  Your own data is intact — every pre-seed row count was re-checked.
  Nightly cron jobs: ${summary.nightlyJobs}
`);
        return;
      }
    }
  }

  // ---- seed --------------------------------------------------------------
  // The baseline must be taken AFTER any teardown, not before. On --reset the
  // preflight count still includes the previous seed's rows, and recording
  // that would make the next teardown believe your own data had vanished.
  if (removing) {
    baseline = await countAll(cfg.supabase, ALL_TABLES);
    log.step(`baseline after teardown: ${baseline.profiles} profiles, ${baseline.matches} matches`);
  }

  // Recorded before the first write, so teardown can prove afterwards that
  // nothing which existed beforehand went missing.
  await saveBaseline(cfg, baseline);

  // The two nightly jobs rewrite seeded fixtures overnight: auto-resolve
  // flips stale results to confirmed (firing Elo and overwriting the
  // calibrated ratings) and cleanup cancels stale open matches. They are
  // backed up into seed_registry and restored by teardown.
  const { data: paused, error: pauseErr } = await cfg.supabase.rpc('seed_pause_nightly_jobs');
  if (pauseErr) {
    log.warn(
      `could not pause the nightly cron jobs: ${pauseErr.message}\n` +
      '    Seeded fixtures may change state overnight. Re-run --reset to restore them.'
    );
  } else {
    log.step(`paused ${paused ?? 0} nightly cron job(s) — teardown puts them back`);
  }

  log.phase('2-4', 'users, profiles, avatars');
  const users = await buildUsers(cfg, log);
  log.ok(`${users.all.length} accounts (${users.players.length} players, ${users.all.length - users.players.length} venue)`);

  log.phase('5', 'venues');
  const venueIds = await buildVenues(cfg, users, opts, log);

  log.phase('6', 'squads, friendships, reports');
  const social = await buildSocial(cfg, users, opts, log);

  log.phase('7-9', 'matches, teams, participants');
  const world = await buildMatches(cfg, users, venueIds, opts, log);
  world.byFixture = new Map(
    world.specs.filter((s) => s.spec?.id).map((s) => [s.spec.id, s])
  );
  log.ok(`${world.specs.length} matches, ${world.participantCount} participants`);

  log.phase('10a-b', 'match results (submitted, then transitioned)');
  await buildResults(cfg, world, users, log);

  log.phase('10c', 'match ratings');
  await buildReviews(cfg, world, users, log);

  log.phase('11', 'finalise matches (real times, statuses, counts)');
  await finaliseMatches(cfg, world, log);

  log.phase('12', 'rating calibration');
  await calibrateRatings(cfg, users, log);

  log.phase('13', 'bookings');
  await buildBookings(cfg, world, users, venueIds, log);

  log.phase('14', 'notifications');
  await buildNotifications(cfg, world, users, log);

  log.phase('15', 'verify');
  const counts = await countAll(cfg.supabase);
  await verify(cfg, users, world, counts, opts, log);

  report(cfg, counts, world, baseline, opts);
}

// --- self-check -------------------------------------------------------------

async function verify(cfg, users, world, counts, opts, log) {
  const failures = [];
  const check = (ok, what) => { if (ok) log.ok(what); else failures.push(what); };

  // One match per status.
  for (const status of Object.values(Status)) {
    const { count } = await cfg.supabase
      .from('matches').select('*', { count: 'exact', head: true }).eq('status', status);
    check((count ?? 0) > 0, `at least one match with status "${status}" (${count})`);
  }

  // Every result state.
  for (const st of ['submitted', 'disputed', 'confirmed', 'abandoned']) {
    const { count } = await cfg.supabase
      .from('match_results').select('*', { count: 'exact', head: true }).eq('status', st);
    check((count ?? 0) > 0, `at least one match_result with status "${st}" (${count})`);
  }

  // The hero's notification list must exceed the service's limit of 50.
  const heroId = users.bySlug.get('test_player').id;
  const { count: notifCount } = await cfg.supabase
    .from('notifications').select('*', { count: 'exact', head: true }).eq('user_id', heroId);
  check((notifCount ?? 0) > 50, `hero has more than 50 notifications (${notifCount})`);

  // Bookings in all three statuses.
  for (const st of ['pending', 'confirmed', 'cancelled']) {
    const { count } = await cfg.supabase
      .from('bookings').select('*', { count: 'exact', head: true }).eq('status', st);
    check((count ?? 0) > 0, `at least one booking with status "${st}" (${count})`);
  }

  // Calibrated ratings actually landed (an UPDATE on a missing row would be
  // silent, which is why calibration upserts).
  for (const c of CALIBRATION) {
    const { data } = await cfg.supabase
      .from('player_ratings').select('rating')
      .eq('player_id', users.bySlug.get(c.slug).id).eq('sport', c.sport).maybeSingle();
    const got = data ? Number(data.rating) : null;
    check(got !== null && Math.abs(got - c.rating) < 0.001,
      `${c.slug} ${c.sport} rating = ${c.rating} (got ${got})`);
  }

  // test_noratings must have no player_ratings rows at all, or RatingsCard
  // would render instead of being skipped entirely.
  const { count: norCount } = await cfg.supabase
    .from('player_ratings').select('*', { count: 'exact', head: true })
    .eq('player_id', users.bySlug.get('test_noratings').id);
  check((norCount ?? 0) === 0, `test_noratings has zero player_ratings rows (${norCount})`);

  // The hero's played counts: two sports unlocked, basketball locked.
  const { data: heroParts } = await cfg.supabase
    .from('match_participants')
    .select('matches(sport, scheduled_at, duration_minutes, status)')
    .eq('player_id', heroId).eq('status', 'confirmed');

  const played = {};
  for (const row of heroParts ?? []) {
    const m = row.matches;
    if (!m || m.status === 'cancelled') continue;
    const end = new Date(m.scheduled_at).getTime() + m.duration_minutes * 60_000;
    if (end > Date.now()) continue;
    played[m.sport] = (played[m.sport] ?? 0) + 1;
  }
  check((played[Sport.Mini5] ?? 0) >= MATCHES_TO_UNLOCK_RATING,
    `hero mini_football_5v5 unlocked (${played[Sport.Mini5] ?? 0} >= ${MATCHES_TO_UNLOCK_RATING})`);
  check((played[Sport.Padel] ?? 0) >= MATCHES_TO_UNLOCK_RATING,
    `hero padel unlocked (${played[Sport.Padel] ?? 0} >= ${MATCHES_TO_UNLOCK_RATING})`);
  check((played[Sport.Basketball] ?? 0) < MATCHES_TO_UNLOCK_RATING,
    `hero basketball still LOCKED (${played[Sport.Basketball] ?? 0} < ${MATCHES_TO_UNLOCK_RATING})`);

  // Everything created must be removable. A seeded row that is not a delete
  // root and does not cascade from one would be permanent.
  const reg = await registeredCount(cfg.supabase);
  check(reg > 0, `seed_registry recorded ${reg} delete roots`);

  if (failures.length) {
    throw new SeedError(
      `${failures.length} verification check(s) failed:\n` +
      failures.map((f) => `    ✗ ${f}`).join('\n')
    );
  }
}

// --- final report -----------------------------------------------------------

function report(cfg, counts, world, baseline, opts) {
  const line = (k, v) => {
    const added = v - (baseline[k] ?? 0);
    return `  ${k.padEnd(22)} ${String(v).padStart(6)}   (+${added} seeded)`;
  };

  console.log(`
── done ${'─'.repeat(52)} ${since()}

Row counts (your pre-existing rows are included and untouched)
${Object.entries(counts).map(([t, n]) => line(t, n)).join('\n')}

Log in at http://localhost:3000/auth/login
  password for every account   ${cfg.password}

  START HERE
${CAST.filter((c) => c.note).map((c) => `    ${c.slug.padEnd(20)} ${c.slug === 'test_reset' && cfg.realEmail ? cfg.realEmail : `${c.slug}@${cfg.emailDomain}`}`).join('\n')}

Fixture URLs — scripts/FIXTURES.md explains what each one proves
${world.specs
  .filter((s) => s.kind === 'scenario' || s.kind === 'canary')
  .map((s) => `  ${String(s.spec.id).padEnd(7)} /matches/${s.id}`)
  .join('\n')}

To remove all of this
  npm run seed:down         deletes exactly the ${counts.matches - (baseline.matches ?? 0)} seeded matches and
                            ${CAST.length + 126} seeded accounts by id, restores the nightly cron
                            jobs, and re-checks that none of your own rows went
                            missing. Your account and data are not touched.
  npm run seed:status       show what is currently seeded without changing it
${opts.includeBreakers ? '' : '  --include-breakers        also seed the EXPECTED TO BREAK fixtures\n'}
Realtime: if you enable it (Dashboard → Database → Replication) do it now,
after seeding — the finalise pass updated every seeded match and would
otherwise have fired ~${world.specs.length} events at any open tab.
`);
}

main().catch((err) => {
  if (err instanceof GateError) {
    console.error(`\nREFUSED: ${err.message}`);
    console.error(`  (the only project this seeder may write to is ${SEED_TARGET_REF})\n`);
  } else if (err instanceof SeedError) {
    console.error(`\nSEED FAILED after ${since()}\n\n  ${err.message}\n`);
    console.error('  Partial data may be present. `npm run seed:status` shows what was\n' +
                  '  registered; `npm run seed:down` removes it.\n');
  } else {
    console.error(`\nSEED FAILED after ${since()}\n`);
    console.error(err);
    console.error('\n  `npm run seed:status` shows what was registered before the failure.\n');
  }
  process.exit(1);
});
