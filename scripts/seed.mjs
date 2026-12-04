#!/usr/bin/env node
/**
 * MatchD test-data seeder.
 *
 *   npm run seed                  seed a fresh project (refuses a non-empty one)
 *   npm run seed -- --reset       wipe, then seed
 *   npm run seed -- --dry-run     run the safety gates and print the plan only
 *   npm run seed:down             teardown only
 *
 * Flags:
 *   --reset              teardown first (required if the project has data)
 *   --teardown-only      teardown and stop (needs --force)
 *   --force              required by --teardown-only
 *   --include-breakers   also seed the fixtures that are EXPECTED TO BREAK
 *   --dry-run            gates + plan, no writes
 *
 * This is the one place in the repo allowed to hold a service_role key. It
 * bypasses every RLS policy, so read scripts/seed/config.mjs before changing
 * anything about how the target project is chosen.
 */

import { loadConfig, assertTarget, GateError } from './seed/config.mjs';
import { teardown } from './seed/teardown.mjs';
import { buildUsers, buildVenues, buildSocial, buildMatches } from './seed/build-world.mjs';
import {
  buildResults, buildReviews, finaliseMatches, calibrateRatings,
  buildBookings, buildNotifications,
} from './seed/build-history.mjs';
import { countAll, SeedError } from './seed/db.mjs';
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
  includeBreakers: has('--include-breakers'),
  dryRun: has('--dry-run'),
};

const unknown = argv.filter((a) => !/^--(reset|teardown-only|force|include-breakers|dry-run)$/.test(a));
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
  target project   ${cfg.targetRef}
  email domain     @${cfg.emailDomain}
  shared password  ${cfg.password}
  real-email acct  ${cfg.realEmail ?? '(none — password reset will not be testable)'}
  breakers         ${opts.includeBreakers ? 'INCLUDED' : 'excluded (pass --include-breakers)'}`);

  for (const w of cfg.warnings) log.warn(w);

  log.phase('0', 'preflight');
  const before = await assertTarget(cfg, { allowNonEmpty: opts.reset || opts.teardownOnly });
  log.ok(`gates passed — project holds ${before.profiles} profiles, ${before.matches} matches`);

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
`);
    return;
  }

  if (opts.reset || opts.teardownOnly) {
    if (opts.teardownOnly && !opts.force) {
      throw new GateError('--teardown-only requires --force. It deletes every seeded row.');
    }
    log.phase('1', 'teardown');
    const summary = await teardown(cfg, log);
    log.ok(`removed ${summary.authUsers} users, ${summary.avatarObjects} avatar objects`);
    if (opts.teardownOnly) {
      console.log(`\nTeardown complete in ${since()}. Project is empty.\n`);
      return;
    }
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

  report(cfg, counts, world, opts);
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

  if (failures.length) {
    throw new SeedError(
      `${failures.length} verification check(s) failed:\n` +
      failures.map((f) => `    ✗ ${f}`).join('\n')
    );
  }
}

// --- final report -----------------------------------------------------------

function report(cfg, counts, world, opts) {
  const line = (k, v) => `  ${k.padEnd(22)} ${v}`;

  console.log(`
── done ${'─'.repeat(52)} ${since()}

Row counts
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

Next
  npm run env:test          point web/ at this project
  (restart next dev)        Next.js reads env at process start
${opts.includeBreakers ? '' : '  --include-breakers        also seed the EXPECTED TO BREAK fixtures\n'}  Enable Realtime now (Dashboard → Database → Replication) on
  matches, match_participants, notifications, match_results.
  Doing it before seeding would have fired ~${world.specs.length} events at any open tab.
`);
}

main().catch((err) => {
  if (err instanceof GateError) {
    console.error(`\nREFUSED: ${err.message}`);
  } else if (err instanceof SeedError) {
    console.error(`\nSEED FAILED after ${since()}\n\n  ${err.message}\n`);
  } else {
    console.error(`\nSEED FAILED after ${since()}\n`);
    console.error(err);
  }
  process.exit(1);
});
