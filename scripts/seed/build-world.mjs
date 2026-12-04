/**
 * Phases 2-9: auth users, profiles, avatars, venues, the social graph, then
 * matches, teams and participants.
 *
 * Everything here writes matches at THE ANCHOR (now - 25h) with status 'open'
 * and current_players at its default 0. build-history.mjs owns the real
 * scheduled_at, status and current_players. See the plan: that one decision is
 * what keeps schedule_match_notification from calling cron.schedule during the
 * bulk insert, keeps enforce_review_deadline happy for every review, and makes
 * update_match_player_count's forced 'full' flip harmless.
 */

import {
  CAST, FILLER_PLAYERS, VENUES, SCENARIOS, FRIENDSHIPS, REPORTS, SQUADS,
  FILLER, HERO_UNLOCK, CALIBRATION, MATCHES_TO_UNLOCK_RATING,
  SPORT_META, Sport, Status, PStatus, MIN, HOUR, DAY,
} from './plan.mjs';
import {
  rng, intRange, pick, pickMany, chance, weighted, inviteCode,
  FIRST_NAMES, SURNAMES, CITIES, MATCH_TITLES, BIOS,
} from './random.mjs';
import { insertMany, mapLimit, avatarSvg, uploadAvatar } from './db.mjs';
import { makeRegistrar, register } from './registry.mjs';

/** now - 25h. Every match is inserted here and re-timed later. */
export const ANCHOR_OFFSET_MIN = -25 * HOUR;

const HERO = 'test_player';

const iso = (offsetMinutes) => new Date(Date.now() + offsetMinutes * 60_000).toISOString();
export const anchorIso = () => iso(ANCHOR_OFFSET_MIN);

const initialsOf = (name, slug) => {
  const src = (name || slug.replace(/^test_/, '')).trim();
  const parts = src.split(/[\s_]+/).filter(Boolean);
  return (parts.length > 1
    ? parts[0][0] + parts[1][0]
    : src.slice(0, 2)
  ).toUpperCase();
};

/**
 * 'test_mate_a@away:waitlist+2^1' in any token order.
 * @ '-' means team_id = NULL.
 */
function parseParticipant(spec) {
  const slug = spec.match(/^[a-z0-9_]+/)[0];
  return {
    slug,
    extra: Number(spec.match(/\+(\d+)/)?.[1] ?? 0),
    extraOpp: Number(spec.match(/\^(\d+)/)?.[1] ?? 0),
    team: spec.match(/@(home|away|-)/)?.[1] ?? 'home',
    status: spec.match(/:(confirmed|waitlist|cancelled)/)?.[1] ?? PStatus.Confirmed,
  };
}

// ===========================================================================
//  Phase 2 + 3 + 4 — users, profiles, avatars
// ===========================================================================

export async function buildUsers(cfg, log) {
  const r = rng('users');

  /** @type {{slug:string, username:string, email:string, accountType:string, fullName:string|null, bio:string|null, location:string|null, avatar:boolean, named:boolean}[]} */
  const specs = [];

  for (const c of CAST) {
    specs.push({
      slug: c.slug,
      username: c.slug,
      email: c.realEmail && cfg.realEmail ? cfg.realEmail : `${c.slug}@${cfg.emailDomain}`,
      accountType: c.accountType ?? 'player',
      fullName: c.fullName === undefined ? null : c.fullName,
      bio: c.bio === undefined ? pick(r, BIOS) : c.bio,
      location: c.location === undefined ? pick(r, CITIES) : c.location,
      avatar: !!c.avatar,
      named: true,
    });
  }

  // Filler players. Profile shape is varied on purpose so the null-handling
  // branches (initials fallback, username-as-display-name, the location/bio
  // line) are everywhere rather than in one hand-picked fixture.
  const usedNames = new Set();
  for (let i = 0; i < FILLER_PLAYERS; i++) {
    const first = pick(r, FIRST_NAMES);
    const last = pick(r, SURNAMES);
    let username = `${first}${intRange(r, 10, 99)}`.toLowerCase();
    while (usedNames.has(username)) username = `${first}${intRange(r, 100, 999)}`.toLowerCase();
    usedNames.add(username);

    const nameStyle = weighted(r, [
      { value: 'full', weight: 6 },
      { value: 'single', weight: 2 },
      { value: 'none', weight: 2 },
    ]);

    specs.push({
      slug: username,
      username,
      email: `${username}@${cfg.emailDomain}`,
      accountType: 'player',
      fullName: nameStyle === 'full' ? `${first} ${last}` : nameStyle === 'single' ? first : null,
      bio: chance(r, 0.45) ? pick(r, BIOS) : null,
      location: chance(r, 0.7) ? pick(r, CITIES) : null,
      avatar: chance(r, 0.16),
      named: false,
    });
  }

  // ---- Phase 2: auth.users ------------------------------------------------
  // Must precede profiles: profiles.id is a hard FK to auth.users(id) and
  // there is no trigger on auth.users to create the profile for us.
  //
  // email_confirm:true is not cosmetic. Without it GoTrue sends a confirmation
  // mail through the shared default SMTP, which is rate-limited to roughly two
  // per hour, and all but the first couple of accounts would fail.
  log.step(`creating ${specs.length} auth users (concurrency 5)`);

  // Registered as they are created, not at the end of the phase: this is the
  // slowest phase and the likeliest to die halfway, and an unregistered auth
  // user is one that `npm run seed:down` would not know to remove.
  const userReg = makeRegistrar(cfg.supabase, 'auth_user');

  const created = await mapLimit(
    specs,
    5,
    async (s) => {
      const { data, error } = await cfg.supabase.auth.admin.createUser({
        email: s.email,
        password: cfg.password,
        email_confirm: true,
        user_metadata: { username: s.username, account_type: s.accountType },
      });
      if (error) {
        if (/already|exists|registered/i.test(error.message)) {
          throw new Error(
            `${s.email} already exists — pass --reset to wipe first. (${error.message})`
          );
        }
        throw new Error(`createUser ${s.email}: ${error.message}`);
      }
      await userReg.add(data.user.id);
      return { ...s, id: data.user.id };
    },
    { onProgress: (done, total) => log.progress(`  ${done}/${total} users`) }
  );
  await userReg.flush();

  // ---- Phase 3: profiles --------------------------------------------------
  // account_type matters here: authStore.fetchProfile silently creates a
  // *player* profile for any signed-in user without one, which would quietly
  // destroy the venue accounts.
  log.step(`inserting ${created.length} profiles`);
  await insertMany(
    cfg.supabase,
    'profiles',
    created.map((u) => ({
      id: u.id,
      username: u.username,
      full_name: u.fullName,
      bio: u.bio,
      location: u.location,
      account_type: u.accountType,
      avatar_url: null, // Phase 4
    })),
    { chunk: 200, select: null }
  );

  // ---- Phase 4: avatars ---------------------------------------------------
  // Separate from Phase 3 so a storage hiccup cannot roll back 200 profiles.
  // Real objects rather than data: URIs, so storageService's list-then-remove
  // path has something to find and the ~1,500 nested profile objects the
  // history feed carries stay small (MD-18).
  const withAvatar = created.filter((u) => u.avatar);
  log.step(`uploading ${withAvatar.length} avatar SVGs`);

  const ra = rng('avatars');
  const hues = withAvatar.map(() => intRange(ra, 0, 359));
  const urls = await mapLimit(withAvatar, 6, async (u, i) =>
    uploadAvatar(cfg.supabase, u.id, avatarSvg(initialsOf(u.fullName, u.slug), hues[i]))
  );
  for (const [i, u] of withAvatar.entries()) {
    const { error } = await cfg.supabase
      .from('profiles')
      .update({ avatar_url: urls[i] })
      .eq('id', u.id);
    if (error) throw new Error(`avatar_url for ${u.username}: ${error.message}`);
  }

  // Exactly one profile gets a data: URI instead, so that rendering path is
  // covered too and there is a long avatar_url to eyeball in the table.
  const dataUriUser = created.find((u) => u.slug === 'test_mate_d');
  if (dataUriUser) {
    const svg = avatarSvg('DT', 280);
    const uri = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    await cfg.supabase.from('profiles').update({ avatar_url: uri }).eq('id', dataUriUser.id);
  }

  const bySlug = new Map(created.map((u) => [u.slug, u]));
  return {
    bySlug,
    all: created,
    players: created.filter((u) => u.accountType === 'player'),
    /** Filler players only — the hero is deliberately kept out of filler
     *  matches so his per-sport played counts stay exactly as designed. */
    fillerPlayers: created.filter((u) => u.accountType === 'player' && !u.named),
  };
}

// ===========================================================================
//  Phase 5 — venues
// ===========================================================================

export async function buildVenues(cfg, users, opts, log) {
  const r = rng('venues');
  const specs = VENUES.filter((v) => !v.breaker || opts.includeBreakers);
  log.step(`inserting ${specs.length} venues`);

  const rows = specs.map((v) => ({
    owner_id: users.bySlug.get(v.owner).id,
    name: v.name,
    description: v.description === undefined ? 'Seeded venue.' : v.description,
    address: v.address,
    city: v.city,
    latitude: Number((37.9 + r() * 2).toFixed(6)),
    longitude: Number((23.6 + r() * 2).toFixed(6)),
    phone: v.phone === undefined ? `+30 210 555 ${intRange(r, 1000, 9999)}` : v.phone,
    email: v.email === undefined ? null : v.email,
    logo_url: v.logo ? 'https://placehold.co/128x128/6c63ff/f0f0ff.png?text=V' : null,
    cover_url: v.cover ? 'https://placehold.co/960x320/1c1c27/8888aa.png?text=Venue' : null,
    sports: v.sports, // null stays null on purpose for the breaker fixture
    amenities: v.amenities,
    verified: !!v.verified,
  }));

  const inserted = await insertMany(cfg.supabase, 'venues', rows, { chunk: 50, select: 'id,name' });
  await register(cfg.supabase, 'venue', inserted.map((v) => v.id));
  const byKey = new Map();
  specs.forEach((v, i) => byKey.set(v.key, inserted[i].id));
  return byKey;
}

// ===========================================================================
//  Phase 6 — squads, friendships, reports
// ===========================================================================

export async function buildSocial(cfg, users, opts, log) {
  const r = rng('social');
  const id = (slug) => users.bySlug.get(slug).id;

  // ---- squads -----------------------------------------------------------
  log.step(`inserting ${SQUADS.length} squads`);
  const squadRows = SQUADS.map((s) => ({ name: s.name, creator_id: id(s.creator) }));
  const squads = await insertMany(cfg.supabase, 'squads', squadRows, { chunk: 50, select: 'id' });

  const memberRows = [];
  SQUADS.forEach((s, i) => {
    for (const m of s.members) memberRows.push({ squad_id: squads[i].id, player_id: id(m) });
  });
  await insertMany(cfg.supabase, 'squad_members', memberRows, { chunk: 100, select: null });

  // ---- friendships ------------------------------------------------------
  // UNIQUE(requester_id, addressee_id), and nothing in the schema stops a
  // self-friendship, so both are guarded here.
  const seen = new Set();
  const friendRows = [];
  const addFriendship = (requester, addressee, status) => {
    if (requester === addressee) return;
    const key = `${requester}|${addressee}`;
    const reverse = `${addressee}|${requester}`;
    if (seen.has(key) || seen.has(reverse)) return;
    seen.add(key);
    friendRows.push({ requester_id: id(requester), addressee_id: id(addressee), status });
  };

  for (const f of FRIENDSHIPS) {
    if (f.breaker && !opts.includeBreakers) continue;
    addFriendship(f.requester, f.addressee, f.status);
  }

  // A background web of friendships among the filler players, so player
  // search and the share-with-friends panel have realistic data.
  const pool = users.fillerPlayers.map((u) => u.slug);
  for (const slug of pool) {
    for (const other of pickMany(r, pool, intRange(r, 0, 4))) {
      addFriendship(slug, other, chance(r, 0.75) ? 'accepted' : 'pending');
    }
  }

  log.step(`inserting ${friendRows.length} friendships`);
  await insertMany(cfg.supabase, 'friendships', friendRows, { chunk: 200, select: null });

  // ---- reports ----------------------------------------------------------
  log.step(`inserting ${REPORTS.length} user reports`);
  await insertMany(
    cfg.supabase,
    'user_reports',
    REPORTS.map((rp) => ({
      reporter_id: id(rp.reporter),
      reported_id: id(rp.reported),
      reason: rp.reason,
      details: rp.details ?? null,
    })),
    { chunk: 50, select: null }
  );

  const squadsByKey = new Map();
  SQUADS.forEach((s, i) => squadsByKey.set(s.key, squads[i].id));
  return { squads: squadsByKey, friendshipCount: friendRows.length };
}

// ===========================================================================
//  Phases 7-9 — matches, teams, participants
// ===========================================================================

/** Build the match row for one scenario, at the anchor. */
function scenarioRow(s, users, venueIds, r) {
  const meta = SPORT_META[s.sport];
  const teamSize = s.teamSize ?? meta.teamSize;
  return {
    creator_id: s.creator ? users.bySlug.get(s.creator).id : null,
    venue_id: s.venue ? venueIds.get(s.venue) ?? null : null,
    sport: s.sport,
    title: `[${s.id}] ${s.title ?? pick(r, MATCH_TITLES)}`,
    description: s.why,
    location_name: s.venue ? VENUES.find((v) => v.key === s.venue).name : pick(r, CITIES) + ' public courts',
    scheduled_at: anchorIso(),
    duration_minutes: s.duration ?? meta.duration,
    max_players: s.maxPlayers ?? teamSize * 2,
    team_size: teamSize,
    min_rating: s.minRating ?? 1.0,
    max_rating: s.maxRating ?? 10.0,
    is_private: !!s.isPrivate,
    invite_code: s.isPrivate ? (s.inviteCode ?? null) : null,
    price_per_player: s.price ?? 0,
    currency: 'EUR',
    status: Status.Open,
    rating_notifications_sent: false,
  };
}

export async function buildMatches(cfg, users, venueIds, opts, log) {
  const r = rng('matches');

  const scenarios = SCENARIOS.filter((s) => !s.breaker || opts.includeBreakers);

  /** Every match we create, in insert order. */
  const specs = [];

  for (const s of scenarios) {
    specs.push({ kind: 'scenario', spec: s, row: scenarioRow(s, users, venueIds, r) });
  }

  // ---- "played count" top-up matches -------------------------------------
  // RatingsCard only SHOWS a rating once that sport has MATCHES_TO_UNLOCK_RATING
  // (5) played matches, counted from listConfirmedForCounting (participant
  // confirmed + match not cancelled + isMatchPast) — NOT from
  // player_ratings.total_matches. So a calibrated rating with no match history
  // behind it renders as a locked "N / 5" row and the colour band never
  // appears. Every calibration target therefore needs real past matches.
  //
  // The hero's basketball target is deliberately BELOW 5, to keep one locked
  // row visible on his own profile.
  const playedTargets = [
    ...HERO_UNLOCK.map((u) => ({ slug: HERO, sport: u.sport, target: u.pastMatches })),
    ...CALIBRATION
      .filter((c) => c.slug !== HERO)
      .map((c) => ({ slug: c.slug, sport: c.sport, target: MATCHES_TO_UNLOCK_RATING })),
  ];

  /** slug|sport -> past confirmed non-cancelled participations from scenarios. */
  const played = new Map();
  for (const s of scenarios) {
    const end = s.at + (s.duration ?? SPORT_META[s.sport].duration);
    if (end >= 0) continue;                 // not past yet
    if (s.status === Status.Cancelled) continue;
    for (const raw of s.participants) {
      const pp = parseParticipant(raw);
      if (pp.status !== PStatus.Confirmed) continue;
      const key = `${pp.slug}|${s.sport}`;
      played.set(key, (played.get(key) ?? 0) + 1);
    }
  }

  for (const t of playedTargets) {
    const have = played.get(`${t.slug}|${t.sport}`) ?? 0;
    for (let i = have; i < t.target; i++) {
      const meta = SPORT_META[t.sport];
      specs.push({
        kind: 'topUp',
        spec: {
          id: `T-${t.slug}-${t.sport}-${i}`,
          kind: 'topUp',
          sport: t.sport,
          at: -(intRange(r, 2, 40) * DAY + intRange(r, 0, 20) * HOUR),
          status: Status.Completed,
          duration: meta.duration,
          forSlug: t.slug,
        },
        row: {
          creator_id: users.bySlug.get(t.slug).id,
          venue_id: null,
          sport: t.sport,
          title: pick(r, MATCH_TITLES),
          description: `Builds ${t.slug}'s played count for ${t.sport} towards the ${MATCHES_TO_UNLOCK_RATING}-match unlock.`,
          location_name: `${pick(r, CITIES)} courts`,
          scheduled_at: anchorIso(),
          duration_minutes: meta.duration,
          max_players: meta.teamSize * 2,
          team_size: meta.teamSize,
          min_rating: 1.0,
          max_rating: 10.0,
          is_private: false,
          invite_code: null,
          price_per_player: 0,
          currency: 'EUR',
          status: Status.Open,
          rating_notifications_sent: false,
        },
      });
    }
  }

  // ---- filler -----------------------------------------------------------
  const sportsPool = [
    Sport.Mini5, Sport.Mini5, Sport.Mini5, Sport.Mini8, Sport.Football,
    Sport.Padel, Sport.Padel, Sport.Tennis, Sport.Basketball, Sport.Volleyball,
  ];

  const makeFiller = (kind, at, status) => {
    const sport = pick(r, sportsPool);
    const meta = SPORT_META[sport];
    const venueKey = chance(r, 0.3) ? pick(r, ['rich', 'crete', 'epirus', 'patra']) : null;
    const venueId = venueKey ? venueIds.get(venueKey) ?? null : null;
    const spec = { id: `F-${specs.length}`, kind, sport, at, status, duration: meta.duration };
    specs.push({
      kind,
      spec,
      row: {
        creator_id: pick(r, users.fillerPlayers).id,
        venue_id: venueId,
        sport,
        title: pick(r, MATCH_TITLES),
        description: chance(r, 0.4) ? 'Bring water and a dark shirt.' : null,
        location_name: venueKey
          ? VENUES.find((v) => v.key === venueKey).name
          : `${pick(r, CITIES)} ${pick(r, ['park', 'courts', 'sports hall', 'pitch'])}`,
        scheduled_at: anchorIso(),
        duration_minutes: meta.duration,
        max_players: meta.teamSize * 2,
        team_size: meta.teamSize,
        min_rating: chance(r, 0.15) ? Number((1 + r() * 3).toFixed(2)) : 1.0,
        max_rating: 10.0,
        is_private: chance(r, 0.08),
        invite_code: null, // filled below for the private ones
        price_per_player: chance(r, 0.25) ? Number((3 + r() * 9).toFixed(2)) : 0,
        currency: 'EUR',
        status: Status.Open,
        rating_notifications_sent: false,
      },
    });
    const last = specs[specs.length - 1];
    if (last.row.is_private) last.row.invite_code = inviteCode(r);
    return last;
  };

  for (let i = 0; i < FILLER.upcoming; i++) {
    makeFiller('fillerUpcoming', intRange(r, 2 * HOUR, 30 * DAY), Status.Open);
  }
  for (let i = 0; i < FILLER.past; i++) {
    const status = weighted(r, [
      { value: Status.Completed, weight: 7 },
      { value: Status.Cancelled, weight: 1 },
      { value: Status.Full, weight: 2 },
    ]);
    makeFiller('fillerPast', -intRange(r, 1 * HOUR, 120 * DAY), status);
  }

  log.step(`inserting ${specs.length} matches at the anchor`);
  const inserted = await insertMany(cfg.supabase, 'matches', specs.map((s) => s.row), {
    chunk: 100,
    select: 'id',
  });
  specs.forEach((s, i) => { s.id = inserted[i].id; });
  // Before match_teams and participants: everything downstream cascades from
  // these ids, so registering them first makes the whole subtree removable
  // even if a later phase fails.
  await register(cfg.supabase, 'match', inserted.map((m) => m.id));

  // ---- the pg_cron canaries ---------------------------------------------
  // Inserted at a genuine future time, so schedule_match_notification really
  // calls cron.schedule. Everything else dodges that path via the anchor, so
  // these are the only proof that pg_cron is enabled and wired up.
  log.step(`inserting ${FILLER.cronCanaries} pg_cron canary matches (real future times)`);
  const canaryRows = [];
  for (let i = 0; i < FILLER.cronCanaries; i++) {
    const meta = SPORT_META[Sport.Mini5];
    canaryRows.push({
      creator_id: users.bySlug.get('test_mate_a').id,
      venue_id: null,
      sport: Sport.Mini5,
      title: `[CRON${i + 1}] Completion-notification canary`,
      description:
        'Inserted at a real future time so schedule_match_notification calls cron.schedule. ' +
        'When it ends, handle_match_completion should fire and notify the participants.',
      location_name: 'Canary Park',
      scheduled_at: iso(20 + i * 10),
      duration_minutes: 10,
      max_players: meta.teamSize * 2,
      team_size: meta.teamSize,
      min_rating: 1.0,
      max_rating: 10.0,
      is_private: false,
      invite_code: null,
      price_per_player: 0,
      currency: 'EUR',
      status: Status.Open,
      rating_notifications_sent: false,
    });
  }
  const canaries = await insertMany(cfg.supabase, 'matches', canaryRows, { chunk: 10, select: 'id' });
  // These are the only matches that really do get a pg_cron job, so missing
  // them from the registry would leave a yearly job firing forever.
  await register(cfg.supabase, 'match', canaries.map((c) => c.id));
  canaries.forEach((c, i) => {
    specs.push({
      kind: 'canary',
      id: c.id,
      spec: { id: `CRON${i + 1}`, kind: 'canary', at: 20 + i * 10, status: Status.Open, sport: Sport.Mini5, duration: 10 },
      row: canaryRows[i],
      skipRetime: true, // its real time is the point; do not move it
    });
  });

  // ---- Phase 8: match_teams ---------------------------------------------
  // Must precede participants (team_id FKs here). UNIQUE(match_id, side).
  const teamRows = [];
  const needsTeams = specs.filter((s) => !(s.kind === 'scenario' && s.spec.noTeams));
  for (const s of needsTeams) {
    teamRows.push({ match_id: s.id, side: 'home', name: 'Home' });
    teamRows.push({ match_id: s.id, side: 'away', name: 'Away' });
  }
  log.step(`inserting ${teamRows.length} match_teams rows`);
  const teams = await insertMany(cfg.supabase, 'match_teams', teamRows, {
    chunk: 200,
    select: 'id,match_id,side',
  });

  const teamsByMatch = new Map();
  for (const t of teams) {
    if (!teamsByMatch.has(t.match_id)) teamsByMatch.set(t.match_id, {});
    teamsByMatch.get(t.match_id)[t.side] = t.id;
  }

  // ---- Phase 9: match_participants --------------------------------------
  // status is written here (the CHECK allows confirmed/waitlist/cancelled) but
  // the forced 'full' flip the insert trigger performs on matches is simply
  // left to be overwritten by the finalise pass.
  const partRows = [];
  /** matchId -> [{player_id, team_id, status, slug, extra, extraOpp}] */
  const participantsByMatch = new Map();

  const addParticipant = (matchId, row) => {
    partRows.push(row);
    if (!participantsByMatch.has(matchId)) participantsByMatch.set(matchId, []);
    participantsByMatch.get(matchId).push(row);
  };

  for (const s of specs) {
    const sides = teamsByMatch.get(s.id) ?? {};

    if (s.kind === 'scenario') {
      for (const raw of s.spec.participants) {
        const pp = parseParticipant(raw);
        const user = users.bySlug.get(pp.slug);
        if (!user) throw new Error(`${s.spec.id}: unknown cast slug "${pp.slug}"`);
        addParticipant(s.id, {
          match_id: s.id,
          player_id: user.id,
          team_id: pp.team === '-' ? null : sides[pp.team] ?? null,
          status: pp.status,
          extra_spots: pp.extra,
          extra_spots_opponent: pp.extraOpp,
          rating_submitted: (s.spec.ratingSubmittedBy ?? []).includes(pp.slug),
          _slug: pp.slug,
          _side: pp.team,
        });
      }
      continue;
    }

    if (s.kind === 'topUp') {
      // The target player plus enough filler players to look like a real game.
      const forSlug = s.spec.forSlug;
      const size = s.row.team_size;
      const others = pickMany(r, users.fillerPlayers, Math.min(size * 2 - 1, 9));
      addParticipant(s.id, {
        match_id: s.id, player_id: users.bySlug.get(forSlug).id, team_id: sides.home,
        status: PStatus.Confirmed, extra_spots: 0, extra_spots_opponent: 0,
        rating_submitted: false, _slug: forSlug, _side: 'home',
      });
      others.forEach((u, i) => addParticipant(s.id, {
        match_id: s.id, player_id: u.id,
        team_id: i % 2 === 0 ? sides.away : sides.home,
        status: PStatus.Confirmed, extra_spots: 0, extra_spots_opponent: 0,
        rating_submitted: false, _slug: u.slug, _side: i % 2 === 0 ? 'away' : 'home',
      }));
      continue;
    }

    // Filler and canaries: the hero is deliberately excluded so his per-sport
    // played counts stay exactly what HERO_UNLOCK designed.
    const capacity = s.row.max_players;
    const fill = s.kind === 'fillerPast'
      ? intRange(r, Math.ceil(capacity * 0.6), capacity)
      : intRange(r, 1, Math.max(1, capacity - 1));
    const chosen = pickMany(r, users.fillerPlayers, fill);
    chosen.forEach((u, i) => addParticipant(s.id, {
      match_id: s.id, player_id: u.id,
      team_id: i % 2 === 0 ? sides.home : sides.away,
      status: PStatus.Confirmed, extra_spots: 0, extra_spots_opponent: 0,
      rating_submitted: false, _slug: u.slug, _side: i % 2 === 0 ? 'home' : 'away',
    }));
  }

  log.step(`inserting ${partRows.length} match_participants rows (each fires the count trigger)`);
  await insertMany(
    cfg.supabase,
    'match_participants',
    partRows.map(({ _slug, _side, ...row }) => row),
    { chunk: 200, select: null }
  );

  return { specs, teamsByMatch, participantsByMatch, participantCount: partRows.length };
}

export { parseParticipant, iso };
