/**
 * Phases 10-14: results, reviews, the finalise pass, rating calibration,
 * bookings and notifications.
 *
 * The ordering here is the load-bearing part of the seeder:
 *
 *   10a  insert match_results as 'submitted'      (update_elo_rating only
 *   10b  UPDATE them into their final state        fires on an UPDATE *into*
 *                                                  confirmed/abandoned)
 *   10c  insert match_ratings, rater-major         (update_player_rating is
 *                                                  order-dependent)
 *   11   finalise matches: real scheduled_at,      (must come after 10c, or
 *        status, current_players                    enforce_review_deadline
 *                                                   would reject those reviews)
 *   12   calibrate player_ratings.rating           (nothing after this may
 *                                                   touch reviews or results)
 *   13   bookings
 *   14   notifications                             (last: needs final match
 *                                                   ids and invite codes)
 */

import {
  SCENARIOS, BOOKINGS, NOTIFICATIONS, CALIBRATION, FILLER,
  SPORT_META, Status, PStatus, RStatus, Winner, MIN, HOUR, DAY,
} from './plan.mjs';
import { rng, intRange, pick, pickMany, chance, weighted, getReviewAssignment, REVIEW_COMMENTS } from './random.mjs';
import { insertMany, assertOk } from './db.mjs';
import { iso } from './build-world.mjs';

const HERO = 'test_player';

/** Matches whose participants should be reviewed, beyond the filler sample. */
const REVIEWED_SCENARIOS = ['S05', 'S17', 'R06', 'R07', 'R08', 'R09', 'V01', 'V03', 'V04'];

// ===========================================================================
//  Phase 10a + 10b — results
// ===========================================================================

export async function buildResults(cfg, world, users, log) {
  const scenarios = world.specs.filter((s) => s.kind === 'scenario' && s.spec.result);
  if (scenarios.length === 0) return 0;

  log.step(`inserting ${scenarios.length} match_results as 'submitted'`);
  const rows = scenarios.map((s) => ({
    match_id: s.id,
    submitted_by: users.bySlug.get(s.spec.result.by).id,
    submitter_team: s.spec.result.team,
    home_score: s.spec.result.home,
    away_score: s.spec.result.away,
    winner_side: s.spec.result.winner,
    status: RStatus.Submitted,
    elo_applied: false,
  }));
  const inserted = await insertMany(cfg.supabase, 'match_results', rows, { chunk: 20, select: 'id,match_id' });
  const resultIdByMatch = new Map(inserted.map((row) => [row.match_id, row.id]));

  // ---- 10b: transitions, one at a time and in a fixed order --------------
  // INSERT ... status='confirmed' would apply NO Elo: update_elo_rating is a
  // BEFORE UPDATE trigger that early-returns unless this is an UPDATE moving
  // INTO confirmed/abandoned from something else.
  let transitions = 0;

  const update = async (resultId, patch, label) => {
    const { error } = await cfg.supabase.from('match_results').update(patch).eq('id', resultId);
    assertOk(error, { op: `result -> ${label}`, table: 'match_results' });
    transitions++;
  };

  for (const s of world.specs.filter((x) => x.kind === 'scenario' && x.spec.result)) {
    const res = s.spec.result;
    const resultId = resultIdByMatch.get(s.id);
    if (!resultId) continue;

    const needsDispute = res.to === RStatus.Disputed || res.viaDisputed;

    if (needsDispute) {
      // stamp_disputed_at sets disputed_at := NOW() on this first transition
      // into 'disputed'. It cannot be back-dated here, and must not be
      // back-dated afterwards either: auto_resolve_stale_results keys on
      // disputed_at being older than 7 days.
      await update(resultId, {
        status: RStatus.Disputed,
        counter_submitted_by: users.bySlug.get(res.counterBy).id,
        counter_home_score: res.counterHome,
        counter_away_score: res.counterAway,
        counter_winner_side: res.counterWinner,
      }, 'disputed');
    }

    if (res.to === RStatus.Confirmed) {
      // The one and only thing that applies Elo, increments total_matches and
      // credits wins. Participants with team_id = NULL are silently skipped
      // by its INNER JOIN on match_teams.
      await update(resultId, { status: RStatus.Confirmed }, 'confirmed');
    } else if (res.to === RStatus.Abandoned) {
      await update(resultId, { status: RStatus.Abandoned }, 'abandoned');
    }
  }

  log.step(`applied ${transitions} result state transitions`);
  return inserted.length;
}

// ===========================================================================
//  Phase 10c — reviews
// ===========================================================================

export async function buildReviews(cfg, world, users, log) {
  const r = rng('reviews');
  const byFixture = world.byFixture;

  /** matchId -> confirmed participants that actually have a team. */
  const reviewable = (matchId) =>
    (world.participantsByMatch.get(matchId) ?? []).filter(
      (p) => p.status === PStatus.Confirmed && p.team_id
    );

  /** raterId -> [{match_id, rated_player_id, sport}] */
  const byRater = new Map();
  const seen = new Set(); // UNIQUE(match_id, rater_id, rated_player_id)

  const addReview = (matchId, sport, rater, target) => {
    if (rater.player_id === target.player_id) return;
    const key = `${matchId}|${rater.player_id}|${target.player_id}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!byRater.has(rater.player_id)) byRater.set(rater.player_id, []);
    byRater.get(rater.player_id).push({
      match_id: matchId,
      rated_player_id: target.player_id,
      sport,
    });
  };

  /** Everyone in the match reviews their assignment. */
  const reviewWholeMatch = (matchId, sport, { onlyRater, limit } = {}) => {
    const parts = reviewable(matchId);
    if (parts.length < 2) return;
    const shaped = parts.map((p) => ({
      player_id: p.player_id,
      team_id: p.team_id,
      status: p.status,
    }));

    const raters = onlyRater
      ? parts.filter((p) => p.player_id === onlyRater)
      : parts;

    for (const rater of raters) {
      const a = getReviewAssignment(shaped, rater.player_id, rater.team_id, matchId);
      let targets = [...a.assignedTeammates, ...a.assignedOpponents];
      if (limit !== undefined) targets = targets.slice(0, limit);
      for (const t of targets) addReview(matchId, sport, rater, t);
    }
  };

  // ---- the curated review fixtures --------------------------------------
  for (const fixtureId of REVIEWED_SCENARIOS) {
    const s = byFixture.get(fixtureId);
    if (!s) continue; // excluded as a breaker
    const spec = s.spec;

    if (spec.prefillHeroReviews !== undefined) {
      // V04: the hero has started but not finished. getReviewAssignment is
      // computed here with the SAME PRNG the rate page uses, so the pre-filled
      // rows land on players the page will actually ask him about.
      reviewWholeMatch(s.id, spec.sport, {
        onlyRater: users.bySlug.get(HERO).id,
        limit: spec.prefillHeroReviews,
      });
      continue;
    }

    reviewWholeMatch(s.id, spec.sport);
  }

  // ---- organic reviews on past filler + top-up matches -------------------
  // These are what give the calibrated players real peer_rating, rating_count
  // and total_matches, so only the displayed `rating` has to be overwritten.
  const pastish = world.specs.filter(
    (s) => (s.kind === 'fillerPast' || s.kind === 'topUp') && s.spec.status !== Status.Cancelled
  );
  for (const s of pickMany(r, pastish, FILLER.reviewsOnPastMatches)) {
    reviewWholeMatch(s.id, s.spec.sport);
  }

  // ---- rater-major ordering + score assignment --------------------------
  // update_player_rating is order-dependent in two ways, both over that
  // rater's OTHER rows: the bias correction uses their lifetime mean
  // (adj = score + (5.0 - rater_avg)), and credibility uses
  // COUNT(DISTINCT rated_player_id), which scales the EMA's alpha from 0.25x
  // up to 1x over the first four distinct ratees.
  //
  // So each rater's first four reviews are deliberately neutral: they build
  // credibility and park the rater's running mean near 5.0, which keeps the
  // bias correction near zero for everything that follows.
  const CREDIBILITY_RUNWAY = [5, 5, 4, 6];
  const rows = [];

  for (const [raterId, items] of byRater) {
    items.forEach((item, i) => {
      const score = i < CREDIBILITY_RUNWAY.length
        ? CREDIBILITY_RUNWAY[i]
        : weighted(r, [
            { value: 3, weight: 1 }, { value: 4, weight: 2 }, { value: 5, weight: 4 },
            { value: 6, weight: 5 }, { value: 7, weight: 4 }, { value: 8, weight: 2 },
            { value: 9, weight: 1 },
          ]);
      rows.push({
        match_id: item.match_id,
        rater_id: raterId,
        rated_player_id: item.rated_player_id,
        sport: item.sport,
        score,
        comment: chance(r, 0.35) ? pick(r, REVIEW_COMMENTS) : null,
      });
    });
  }

  log.step(`inserting ${rows.length} match_ratings rows, rater-major (each fires update_player_rating)`);
  await insertMany(cfg.supabase, 'match_ratings', rows, { chunk: 100, select: null });
  return rows.length;
}

// ===========================================================================
//  Phase 11 — the finalise pass
// ===========================================================================

/**
 * Writes every match's real scheduled_at, status and current_players.
 *
 * Done as an upsert on the primary key, which PostgREST turns into
 * INSERT ... ON CONFLICT (id) DO UPDATE. That matters: on a conflict Postgres
 * runs the UPDATE triggers, NOT the AFTER INSERT ones, so
 * schedule_match_notification does not fire and no cron jobs are created for
 * the matches that are about to become future-dated. The only trigger that
 * does fire is unschedule_on_cancel, which is exception-wrapped.
 */
export async function finaliseMatches(cfg, world, log) {
  const rows = [];

  for (const s of world.specs) {
    if (s.skipRetime) continue; // the pg_cron canaries keep their real time

    const parts = world.participantsByMatch.get(s.id) ?? [];
    const occupancy = parts.reduce(
      (sum, p) => sum + 1 + (p.extra_spots ?? 0) + (p.extra_spots_opponent ?? 0),
      0
    );

    const spec = s.spec;
    rows.push({
      ...s.row,
      id: s.id,
      scheduled_at: iso(spec.at),
      duration_minutes: spec.duration ?? s.row.duration_minutes,
      status: spec.status,
      current_players: spec.currentPlayers ?? occupancy,
      // TRUE on past matches so that browsing a match detail page does not
      // fire the notify_match_completion RPC and spray match_completed rows
      // at every participant. One fixture is left FALSE on purpose.
      rating_notifications_sent:
        spec.ratingNotificationsSent !== undefined
          ? spec.ratingNotificationsSent
          : spec.at < 0,
      confirmation_sent_at: spec.confirmationSentAt ? iso(0) : null,
    });
  }

  log.step(`finalising ${rows.length} matches (real times, statuses, counts)`);
  const { error } = await cfg.supabase.from('matches').upsert(rows, { onConflict: 'id' });
  assertOk(error, { op: 'finalise upsert', table: 'matches' });
  return rows.length;
}

// ===========================================================================
//  Phase 12 — rating calibration
// ===========================================================================

/**
 * Overwrites ONLY player_ratings.rating, for the handful of named players
 * whose colour band or gate behaviour has to be exact.
 *
 * peer_rating, elo_rating, elo_applied, rating_count, total_matches and wins
 * stay exactly as the triggers computed them: rating_count drives the blend
 * weight in both trigger functions and wins is rendered verbatim by
 * RatingsCard, so faking them would produce internally inconsistent data.
 *
 * This has to be a direct write because the bands are not organically
 * reachable. Once elo_applied is true the combined rating is
 * 0.4*elo + 0.6*peer, and Elo moves by only 0.8/sqrt(team_size) per match
 * with shrinking gains, so even a perfect peer_rating of 10 caps the combined
 * value near 6.9 — the gold band (>= 8) cannot happen on its own.
 *
 * Upsert rather than update: if the player has no row in that sport yet, the
 * UPDATE would silently match zero rows and the fixture would quietly fail.
 */
export async function calibrateRatings(cfg, users, log) {
  const rows = CALIBRATION.map((c) => ({
    player_id: users.bySlug.get(c.slug).id,
    sport: c.sport,
    rating: c.rating,
  }));

  log.step(`calibrating ${rows.length} player_ratings.rating values`);
  const { error } = await cfg.supabase
    .from('player_ratings')
    .upsert(rows, { onConflict: 'player_id,sport' });
  assertOk(error, { op: 'calibrate upsert', table: 'player_ratings' });
  return rows.length;
}

// ===========================================================================
//  Phase 13 — bookings
// ===========================================================================

export async function buildBookings(cfg, world, users, venueIds, log) {
  const r = rng('bookings');
  const rows = [];

  for (const b of BOOKINGS) {
    const venueId = venueIds.get(b.venue);
    if (!venueId) continue; // its venue was a breaker and is excluded
    const start = iso(b.startsInMin);
    rows.push({
      venue_id: venueId,
      match_id: b.linkMatch ? world.byFixture.get(b.linkMatch)?.id ?? null : null,
      booked_by: b.bookedBy ? users.bySlug.get(b.bookedBy).id : null,
      field_name: b.field === undefined ? pick(r, ['Court 1', 'Pitch A']) : b.field,
      starts_at: start,
      ends_at: iso(b.startsInMin + b.durationMin),
      status: b.status,
      notes: b.notes ?? null,
    });
  }

  log.step(`inserting ${rows.length} bookings`);
  await insertMany(cfg.supabase, 'bookings', rows, { chunk: 50, select: null });
  return rows.length;
}

// ===========================================================================
//  Phase 14 — notifications
// ===========================================================================

export async function buildNotifications(cfg, world, users, log) {
  const r = rng('notifications');
  const heroId = users.bySlug.get(HERO).id;
  const rows = [];

  const matchData = (fixtureId, extra = {}) => {
    const s = world.byFixture.get(fixtureId);
    if (!s) return null;
    return { match_id: s.id, sport: s.row.sport, ...extra };
  };

  for (const n of NOTIFICATIONS) {
    let data = null;
    if (n.nullData) {
      data = null; // the dead-click fixture
    } else if (n.match) {
      const extra = {};
      if (n.withCode) extra.invite_code = world.byFixture.get(n.match)?.row.invite_code ?? null;
      if (n.unknownSport) extra.sport = 'underwater_hockey';
      data = matchData(n.match, extra);
      if (!data) continue; // its match was a breaker and is excluded
    } else if (n.from) {
      data = { sender_id: users.bySlug.get(n.from).id };
    }

    rows.push({
      user_id: heroId,
      type: n.type,
      title: n.title,
      body: n.body ?? null,
      data,
      read: !!n.read,
      created_at: iso(-n.ageMin),
    });
  }

  // Pad past notificationService.list's limit of 50, with strictly descending
  // created_at, so the truncation boundary is deterministic and you can point
  // at the rows that are unreachable from the UI.
  const pastMatches = world.specs.filter((s) => s.kind === 'fillerPast');
  let age = 700;
  while (rows.length < 58) {
    const s = pick(r, pastMatches);
    rows.push({
      user_id: heroId,
      type: 'match_completed',
      title: 'Match finished',
      body: `Padding row ${rows.length + 1} — exists to push the list past its limit of 50.`,
      data: { match_id: s.id, sport: s.row.sport },
      read: chance(r, 0.6),
      created_at: iso(-age),
    });
    age += intRange(r, 40, 180);
  }

  // A handful for the mirror account and some filler users, so their
  // notification pages are not empty when you log in as them.
  for (const slug of ['test_rival', 'test_mate_a', 'test_mate_b', 'test_newbie']) {
    if (slug === 'test_newbie') continue; // deliberately left with nothing
    const uid = users.bySlug.get(slug).id;
    for (let i = 0; i < 6; i++) {
      const s = pick(r, pastMatches);
      rows.push({
        user_id: uid,
        type: pick(r, ['match_completed', 'friend_request', 'match_invite', 'rate_players']),
        title: 'Seeded notification',
        body: null,
        data: { match_id: s.id, sport: s.row.sport },
        read: chance(r, 0.5),
        created_at: iso(-intRange(r, 30, 4000)),
      });
    }
  }

  log.step(`inserting ${rows.length} notifications (${rows.filter((x) => x.user_id === heroId).length} for the hero)`);
  await insertMany(cfg.supabase, 'notifications', rows, { chunk: 200, select: null });
  return rows.length;
}
