/**
 * THE FIXTURE SPEC — pure data, no I/O.
 *
 * This is the file you edit to add a fixture. Every scenario carries a `why`
 * naming the UI branch it exists to reach; scripts/FIXTURES.md is generated
 * from these, so a fixture without a `why` is a fixture nobody will know how
 * to use.
 *
 * Values mirror shared/enums/ and shared/constants/sports.ts. They are plain
 * strings because the seeder is .mjs and cannot import the TypeScript enums —
 * if you change an enum over there, change it here too.
 */

// --- enum mirrors -----------------------------------------------------------

export const Sport = {
  Football: 'football',
  Mini5: 'mini_football_5v5',
  Mini8: 'mini_football_8v8',
  Padel: 'padel',
  Tennis: 'tennis',
  Basketball: 'basketball',
  Volleyball: 'volleyball',
  Other: 'other',
};

export const Status = {
  Open: 'open',
  Full: 'full',
  InProgress: 'in_progress',
  Completed: 'completed',
  Cancelled: 'cancelled',
};

export const PStatus = { Confirmed: 'confirmed', Waitlist: 'waitlist', Cancelled: 'cancelled' };
export const RStatus = {
  Submitted: 'submitted',
  Confirmed: 'confirmed',
  Disputed: 'disputed',
  Abandoned: 'abandoned',
};
export const Winner = { Home: 'home', Away: 'away', Draw: 'draw' };

/** team_size and default duration per sport, from shared/constants/sports.ts. */
export const SPORT_META = {
  [Sport.Football]: { teamSize: 11, duration: 90 },
  [Sport.Mini5]: { teamSize: 5, duration: 60 },
  [Sport.Mini8]: { teamSize: 8, duration: 70 },
  [Sport.Padel]: { teamSize: 2, duration: 90 },
  [Sport.Tennis]: { teamSize: 1, duration: 60 },
  [Sport.Basketball]: { teamSize: 5, duration: 60 },
  [Sport.Volleyball]: { teamSize: 6, duration: 60 },
  [Sport.Other]: { teamSize: 4, duration: 60 },
};

export const MIN = 1;
export const HOUR = 60;
export const DAY = 24 * HOUR;

// --- the named cast ---------------------------------------------------------
//
// `slug` is both the username and the local part of the email, so it must be
// unique. `avatar` true means a real SVG object in the avatars bucket.

export const CAST = [
  {
    slug: 'test_player',
    role: 'hero',
    fullName: 'Sam Theodorou',
    bio: 'The account to log in as. Friends, notifications and matches in every state.',
    location: 'Athens',
    avatar: true,
    note: 'THE account to start from. Everything below is arranged around this user.',
  },
  {
    slug: 'test_rival',
    role: 'rival',
    fullName: 'Alex Renos',
    bio: 'Log in as this one to see the other side of a result dispute or a friend request.',
    location: 'Athens',
    avatar: true,
    note: 'The mirror account. Every two-sided flow has this user on the far end.',
  },
  { slug: 'test_mate_a', role: 'mate', fullName: 'Nikos Pappas', location: 'Athens', avatar: true },
  { slug: 'test_mate_b', role: 'mate', fullName: 'Giorgos Vlachos', location: 'Piraeus', avatar: true },
  { slug: 'test_mate_c', role: 'mate', fullName: 'Dimitra Makri', location: 'Glyfada', avatar: true },
  { slug: 'test_mate_d', role: 'mate', fullName: 'Luca Rossi', location: 'Athens', avatar: false },
  {
    slug: 'test_newbie',
    role: 'newbie',
    fullName: null,
    bio: null,
    location: null,
    avatar: false,
    note: 'Every empty state at once: no avatar, no full_name, no bio, no friends, no matches, no ratings.',
  },
  {
    slug: 'test_noratings',
    role: 'noratings',
    fullName: 'Petros Samaras',
    location: 'Volos',
    avatar: false,
    note: 'Has matches but zero player_ratings rows, so RatingsCard renders nothing at all.',
  },
  { slug: 'test_band_red', role: 'band', fullName: 'Kostas Antoniou', location: 'Larissa', avatar: true },
  { slug: 'test_band_amber', role: 'band', fullName: 'Eleni Christou', location: 'Patra', avatar: true },
  { slug: 'test_band_green', role: 'band', fullName: 'Marco Ferrari', location: 'Athens', avatar: true },
  { slug: 'test_band_gold', role: 'band', fullName: 'Sofia Nikolaidis', location: 'Chania', avatar: true },
  {
    slug: 'test_gate_low',
    role: 'gate',
    fullName: 'Manos Tsiolis',
    location: 'Serres',
    avatar: false,
    note: 'Rating 1.8 — blocked by the min_rating gate on S22.',
  },
  {
    slug: 'test_gate_high',
    role: 'gate',
    fullName: 'Thanasis Karagiannis',
    location: 'Kavala',
    avatar: false,
    note: 'Rating 9.4 — blocked by the max_rating ceiling on S23.',
  },
  {
    slug: 'test_blocked',
    role: 'blocked',
    fullName: 'Zed Horvat',
    location: 'Corfu',
    avatar: false,
    note: 'EXPECTED TO BREAK. A blocked friendship is invisible to friendService.listAll, so the profile offers "Add Friend" and the insert then surfaces a raw 23505.',
  },
  {
    slug: 'test_reported',
    role: 'reported',
    fullName: 'Kim Novak',
    location: 'Rhodes',
    avatar: false,
    note: 'Already reported by the hero — reporting again returns 23505 and the friendly duplicate message.',
  },
  {
    slug: 'test_reset',
    role: 'reset',
    fullName: 'Reset Tester',
    location: 'Athens',
    avatar: false,
    realEmail: true,
    note: 'The only account on a real, deliverable address. Use it for /auth/forgot-password end to end. Resetting it does NOT change the shared password of any other account.',
  },
  {
    slug: 'test_venue',
    role: 'venue',
    accountType: 'venue',
    fullName: 'Arena North',
    location: 'Marousi',
    avatar: true,
    note: 'Venue owner with one venue and bookings in all three statuses.',
  },
  {
    slug: 'test_venue_empty',
    role: 'venue',
    accountType: 'venue',
    fullName: 'Pending Sports Ltd',
    location: 'Kifisia',
    avatar: false,
    note: 'Venue account with NO venues row — the dashboard shows "No bookings yet".',
  },
  {
    slug: 'test_venue_double',
    role: 'venue',
    accountType: 'venue',
    fullName: 'Twin Courts Group',
    location: 'Alimos',
    avatar: false,
    note: 'EXPECTED TO BREAK. Owns two venues, and venueService.getIdByOwner uses .single(), which errors. The failure is SILENT: the dashboard renders the same "No bookings yet" as an owner with no venue at all.',
  },
  { slug: 'test_venue_c', role: 'venue', accountType: 'venue', fullName: 'Seaside Padel Club', location: 'Voula', avatar: false },
  { slug: 'test_venue_d', role: 'venue', accountType: 'venue', fullName: 'Olympia Indoor', location: 'Thessaloniki', avatar: false },
  { slug: 'test_venue_e', role: 'venue', accountType: 'venue', fullName: 'Heraklion Sportpark', location: 'Heraklion', avatar: false },
  { slug: 'test_venue_f', role: 'venue', accountType: 'venue', fullName: 'Ioannina Athletic', location: 'Ioannina', avatar: false },
  { slug: 'test_venue_g', role: 'venue', accountType: 'venue', fullName: 'Patra Courts', location: 'Patra', avatar: false },
];

/** How many anonymous filler players to create on top of the named cast. */
export const FILLER_PLAYERS = 126;

// --- venues -----------------------------------------------------------------

export const VENUES = [
  {
    key: 'rich',
    owner: 'test_venue',
    name: 'Arena North',
    description: 'Four floodlit 5-a-side pitches, two padel courts and a bar that stays open late.',
    address: '14 Kifisias Avenue',
    city: 'Marousi',
    phone: '+30 210 555 0144',
    email: 'bookings@arenanorth.test',
    logo: true,
    cover: true,
    verified: true,
    sports: [Sport.Mini5, Sport.Mini8, Sport.Padel, Sport.Basketball],
    amenities: ['Parking', 'Showers', 'Changing rooms', 'Floodlights', 'Bar'],
    why: 'Every optional block on /venues/[id] populated at once.',
  },
  {
    key: 'bare',
    owner: 'test_venue_c',
    name: 'Seaside Padel Club',
    description: null,
    address: '2 Paraliaki',
    city: 'Voula',
    phone: null,
    email: null,
    logo: false,
    cover: false,
    verified: false,
    sports: [], // '{}' not NULL — see the breaker note below
    amenities: [],
    why: 'Every optional block ABSENT: placeholder logo, no verified tick, no description, no contact, and neither the Sports nor the Amenities section.',
  },
  {
    key: 'double_a',
    owner: 'test_venue_double',
    name: 'Twin Courts East',
    address: '8 Alimou',
    city: 'Alimos',
    verified: false,
    sports: [Sport.Tennis, Sport.Padel],
    amenities: ['Parking'],
    why: 'First of two venues on one owner — the getIdByOwner .single() break.',
  },
  {
    key: 'double_b',
    owner: 'test_venue_double',
    name: 'Twin Courts West',
    address: '9 Alimou',
    city: 'Alimos',
    verified: false,
    sports: [Sport.Tennis],
    amenities: [],
    why: 'Second of two venues on one owner.',
  },
  {
    key: 'nullsports',
    owner: 'test_venue_d',
    name: 'Olympia Indoor',
    address: '40 Egnatia',
    city: 'Thessaloniki',
    verified: true,
    logo: true,
    sports: null, // NULL, not '{}'
    amenities: null,
    breaker: true,
    why: 'EXPECTED TO BREAK (--include-breakers only). venues.sports is read as venue.sports.length with no null guard, so /venues/[id] throws. amenities IS guarded, which is what makes the asymmetry worth seeing.',
  },
  {
    key: 'crete',
    owner: 'test_venue_e',
    name: 'Heraklion Sportpark',
    address: '77 Knossou',
    city: 'Heraklion',
    verified: true,
    cover: true,
    sports: [Sport.Football, Sport.Mini8],
    amenities: ['Parking', 'Showers', 'Cafe'],
    why: 'A second fully-populated venue, so venue_id on filler matches has somewhere to point.',
  },
  {
    key: 'epirus',
    owner: 'test_venue_f',
    name: 'Ioannina Athletic Club',
    address: '5 Dodonis',
    city: 'Ioannina',
    verified: false,
    sports: [Sport.Basketball, Sport.Volleyball],
    amenities: ['Indoor courts', 'Lockers'],
    why: 'Filler venue.',
  },
  {
    key: 'patra',
    owner: 'test_venue_g',
    name: 'Patra Courts',
    address: '21 Korinthou',
    city: 'Patra',
    verified: false,
    sports: [Sport.Tennis],
    amenities: ['Equipment rental'],
    why: 'Filler venue.',
  },
];

// --- scenario matches -------------------------------------------------------
//
// Shorthand in `participants`: 'slug' | 'slug@away' | 'slug@away:waitlist'
//   '+2'  after a slug reserves 2 extra_spots on their own team
//   '^1'  reserves 1 extra_spots_opponent on the other team
//   '@-'  puts them on no team at all (team_id = NULL)

const p = (spec) => spec;

export const SCENARIOS = [
  // ---- the five match statuses -------------------------------------------
  {
    id: 'S01', why: 'The happy path: open, upcoming, joinable. The one state with a working Join button.',
    sport: Sport.Mini5, at: +3 * DAY, status: Status.Open, creator: 'test_mate_a',
    participants: ['test_mate_a', 'test_mate_b@away', 'test_rival'],
    expect: 'Join Match enabled. 3/10 players.',
  },
  {
    id: 'S02', why: 'status=full while the hero IS a participant, so it stays visible in the feed.',
    sport: Sport.Padel, at: +2 * DAY, status: Status.Full, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    expect: 'FULL badge, no Join. Visible on / because the hero is in it.',
  },
  {
    id: 'S03', why: 'status=full and the hero is NOT in it — filterVisibleMatches must hide it from the feed.',
    sport: Sport.Padel, at: +2 * DAY, status: Status.Full, creator: 'test_mate_c',
    participants: ['test_mate_c', 'test_mate_d', 'test_band_red@away', 'test_band_amber@away'],
    expect: 'Absent from /. Reachable only by direct URL.',
  },
  {
    id: 'S04', why: 'in_progress — nothing in the app ever sets this status (MD-25), so it can only be seeded.',
    sport: Sport.Basketball, at: -30 * MIN, duration: 60, status: Status.InProgress, creator: 'test_rival',
    participants: ['test_player', 'test_rival', 'test_mate_a', 'test_mate_b@away', 'test_mate_c@away', 'test_mate_d@away'],
    expect: 'Red "IN PROGRESS" badge. Excluded from the upcoming feed.',
  },
  {
    id: 'S05', why: 'A plain completed match with no result row, inside the review window.',
    sport: Sport.Mini5, at: -2 * DAY, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_mate_b', 'test_rival@away', 'test_mate_c@away', 'test_mate_d@away'],
    expect: 'Report Result button. Rate Players available.',
  },
  {
    id: 'S06', why: 'cancelled — excluded from the upcoming feed but still listed in Recent Matches (MD-11).',
    sport: Sport.Tennis, at: -5 * DAY, status: Status.Cancelled, creator: 'test_player',
    participants: ['test_player', 'test_rival@away'],
    expect: 'Red CANCELLED badge. Appears on /profile under Recent Matches.',
  },

  // ---- occupancy and holds ------------------------------------------------
  {
    id: 'S08', why: 'DB status is open but held spots push occupancy to max_players, so the UI reads FULL (MD-31).',
    sport: Sport.Mini5, at: +4 * DAY, status: Status.Open, creator: 'test_mate_a',
    participants: ['test_mate_a+4', 'test_mate_b@away+4'],
    expect: 'FULL badge and a disabled Join, while matches.status is still "open" in the database.',
  },
  {
    id: 'S09', why: 'Over-booked: occupancy exceeds max_players, so spotsLeft goes negative and emptySlots clamps to 0.',
    sport: Sport.Padel, at: +5 * DAY, status: Status.Open, creator: 'test_mate_c',
    participants: ['test_mate_c+3', 'test_mate_d@away+2'],
    expect: 'Reads 9/4 players. No "spots left" text, no empty slots.',
  },
  {
    id: 'S10', why: 'One team filled entirely by extra_spots_opponent holds — nobody is actually on it.',
    sport: Sport.Mini5, at: +6 * DAY, status: Status.Open, creator: 'test_mate_b',
    participants: ['test_mate_b^5', 'test_mate_a'],
    expect: 'The away panel is five reserved slots with no participant rows, and its Join button is disabled and labelled Full.',
  },
  {
    id: 'S11', why: 'Participants in waitlist and cancelled status — allowed by the CHECK, never filtered out of occupancy or TeamSlots.',
    sport: Sport.Mini8, at: +7 * DAY, status: Status.Open, creator: 'test_mate_a',
    participants: ['test_mate_a', 'test_mate_b@home:waitlist', 'test_mate_c@away:cancelled', 'test_rival@away'],
    expect: 'All four appear in the team panels and count towards occupancy, but only the confirmed two are offered for review.',
  },
  {
    id: 'S12', why: 'A participant with team_id = NULL — invisible to both team panels and skipped by the Elo loop.',
    sport: Sport.Basketball, at: -3 * DAY, status: Status.Completed, creator: 'test_mate_a',
    participants: ['test_mate_a', 'test_mate_b', 'test_rival@away', 'test_mate_c@away', 'test_noratings@-'],
    expect: 'test_noratings is in match_participants but in neither team panel.',
  },
  {
    id: 'S13', why: 'current_players stored deliberately wrong (2) against a derived occupancy of 9 — the counter-drift case.',
    sport: Sport.Mini5, at: +8 * DAY, status: Status.Open, creator: 'test_mate_d',
    participants: ['test_mate_d+3', 'test_mate_a@away+3'],
    currentPlayers: 2,
    expect: 'The card and hero read 9/10 from the rows while matches.current_players says 2.',
  },

  // ---- time edges ---------------------------------------------------------
  {
    id: 'S14', why: 'scheduled_at is past but scheduled_at + duration is not: past to the feed query, not past to isMatchPast.',
    sport: Sport.Football, at: -45 * MIN, duration: 120, status: Status.Open, creator: 'test_mate_a',
    participants: ['test_player', 'test_mate_a', 'test_mate_b@away'],
    expect: 'Only in the History feed, yet the detail page still offers Join/Leave and shows no result section.',
  },
  {
    id: 'S16', why: 'A past, still-open match created by the hero — the only route to MatchHappenedPrompt.',
    sport: Sport.Mini5, at: -6 * HOUR, status: Status.Open, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    expect: '"Did this match happen?" prompt. ONE-SHOT — answering it consumes the fixture.',
  },
  {
    id: 'S17', why: 'A past match with rating_notifications_sent = false, so opening it fires the notify_match_completion RPC.',
    sport: Sport.Volleyball, at: -4 * DAY, status: Status.Completed, creator: 'test_mate_c',
    participants: ['test_player', 'test_mate_c', 'test_mate_a', 'test_rival@away', 'test_mate_b@away', 'test_mate_d@away'],
    ratingNotificationsSent: false,
    expect: 'ONE-SHOT. Open it, then check /notifications for a brand-new match_completed row.',
  },
  {
    id: 'S18', why: 'An open match with confirmation_sent_at set to now — what auto_cleanup_unconfirmed_matches keys on.',
    sport: Sport.Mini5, at: +9 * DAY, status: Status.Open, creator: 'test_mate_b',
    participants: ['test_mate_b', 'test_mate_a@away'],
    confirmationSentAt: true,
    expect: 'Normal looking. Only matters if you re-enable the nightly cleanup job.',
  },

  // ---- private matches ----------------------------------------------------
  {
    id: 'S19', why: 'Private with a valid invite code — the code gate.',
    sport: Sport.Mini5, at: +4 * DAY, status: Status.Open, creator: 'test_mate_a',
    isPrivate: true, inviteCode: 'MD7K2A',
    participants: ['test_mate_a', 'test_mate_b@away'],
    expect: 'Only an "Enter Invite Code" button. A wrong code toasts; MD7K2A unlocks Join. Lower case works too.',
  },
  {
    id: 'S20', why: 'Private with invite_code = NULL — verifyCode can never succeed, so it is permanently unjoinable.',
    sport: Sport.Padel, at: +5 * DAY, status: Status.Open, creator: 'test_mate_c',
    isPrivate: true, inviteCode: null,
    participants: ['test_mate_c', 'test_mate_d@away'],
    breaker: true,
    expect: 'EXPECTED TO BREAK. The code panel accepts input and rejects everything, forever.',
  },
  {
    id: 'S21', why: 'Private match whose invite code is delivered by a match_invite notification, for the ?code= auto-verify path.',
    sport: Sport.Basketball, at: +6 * DAY, status: Status.Open, creator: 'test_rival',
    isPrivate: true, inviteCode: 'MD9Z3B',
    participants: ['test_rival', 'test_mate_a@away'],
    expect: 'Reach it from /notifications, not by URL: the link carries ?code= and the gate is already satisfied.',
  },

  // ---- rating gates -------------------------------------------------------
  {
    id: 'S22', why: 'min_rating = 4.0 — blocks test_gate_low (1.8) and admits the hero (6.5).',
    sport: Sport.Mini5, at: +3 * DAY, status: Status.Open, creator: 'test_band_green',
    minRating: 4.0,
    participants: ['test_band_green', 'test_band_gold@away'],
    expect: 'As test_gate_low: "This match requires a rating between 4 and 10. Yours: 1.8". As the hero: joins.',
  },
  {
    id: 'S23', why: 'max_rating = 6.0 — a ceiling, which blocks the hero (6.5) and test_gate_high (9.4).',
    sport: Sport.Tennis, at: +4 * DAY, status: Status.Open, creator: 'test_band_red',
    maxRating: 6.0,
    participants: ['test_band_red'],
    expect: 'The hero is refused by his own rating being too HIGH — the less obvious half of the gate.',
  },
  {
    id: 'S24', why: 'min_rating = 2.0 in a sport the hero has no player_ratings row for, so getForSport falls back to DEFAULT_RATING.',
    sport: Sport.Volleyball, at: +5 * DAY, status: Status.Open, creator: 'test_mate_d',
    minRating: 2.0,
    participants: ['test_mate_d', 'test_mate_a@away'],
    expect: 'The hero joins on the 2.0 fallback. Raise min_rating above 2.0 and a brand-new player is locked out of the sport entirely.',
  },

  // ---- match shape oddities ----------------------------------------------
  {
    id: 'S25', why: 'venue_id set — the create wizard never does this (MD-13).',
    sport: Sport.Mini5, at: +2 * DAY, status: Status.Open, creator: 'test_mate_a', venue: 'rich',
    participants: ['test_mate_a', 'test_mate_b@away'],
    expect: 'Cards and the hero show the venue name instead of location_name, and the creator card gains a link to /venues/[id].',
  },
  {
    id: 'S26', why: 'price_per_player > 0 — also unreachable from the wizard (MD-17).',
    sport: Sport.Padel, at: +3 * DAY, status: Status.Open, creator: 'test_mate_c', venue: 'rich',
    price: 7.5,
    participants: ['test_mate_c', 'test_mate_d@away'],
    expect: 'Amber "€7.50" in the card footer instead of the green "Free".',
  },
  {
    id: 'S28', why: 'creator_id = NULL, as left behind by ON DELETE SET NULL when a creator deletes their account.',
    sport: Sport.Mini5, at: +4 * DAY, status: Status.Open, creator: null,
    participants: ['test_mate_a', 'test_mate_b@away'],
    expect: 'No "Created by" row at all — MatchCreatorCard returns null with neither a profile nor a venue.',
  },
  {
    id: 'S29', why: 'No match_teams rows — the partial-create left by a failure between the two inserts (MD-19).',
    sport: Sport.Mini5, at: +5 * DAY, status: Status.Open, creator: 'test_mate_a',
    noTeams: true,
    participants: ['test_mate_a@-', 'test_mate_b@-'],
    breaker: true,
    expect: 'EXPECTED TO BREAK. No Teams card, myTeamSide is null, and the result flow can never determine whose turn it is.',
  },
  {
    id: 'S30', why: "sport = 'other' — the SPORTS lookup fallback.",
    sport: Sport.Other, at: +6 * DAY, status: Status.Open, creator: 'test_mate_d',
    participants: ['test_mate_d', 'test_mate_a@away'],
    expect: 'Grey strip and a 🏅 emoji from the Other config.',
  },

  // ---- the nine result states (match_results is UNIQUE(match_id)) --------
  {
    id: 'R01', why: 'Completed, participant, NO result row yet.',
    sport: Sport.Mini5, at: -1 * DAY, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    expect: '"Report Result" button.',
  },
  {
    id: 'R02', why: 'submitted by MY team — waiting on the opponent.',
    sport: Sport.Mini5, at: -1 * DAY - 2 * HOUR, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    result: { by: 'test_player', team: 'home', home: 4, away: 2, winner: Winner.Home, to: RStatus.Submitted },
    expect: 'As the hero: WaitingCard showing 4-2. As test_rival: Accept / Dispute.',
  },
  {
    id: 'R03', why: 'submitted by the OTHER team — my turn to accept or dispute.',
    sport: Sport.Mini5, at: -1 * DAY - 4 * HOUR, status: Status.Completed, creator: 'test_rival',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    result: { by: 'test_rival', team: 'away', home: 1, away: 5, winner: Winner.Away, to: RStatus.Submitted },
    expect: '"Other team reported" with Accept and Dispute.',
  },
  {
    id: 'R04', why: 'disputed, and I am the original submitter — their counter-score is on the table.',
    sport: Sport.Mini5, at: -2 * DAY - 1 * HOUR, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    result: {
      by: 'test_player', team: 'home', home: 6, away: 3, winner: Winner.Home, to: RStatus.Disputed,
      counterBy: 'test_rival', counterHome: 3, counterAway: 6, counterWinner: Winner.Away,
    },
    expect: '"Other team disputes" with Reject / Accept counter.',
  },
  {
    id: 'R05', why: 'disputed, and I am the disputer — now waiting on them.',
    sport: Sport.Mini5, at: -2 * DAY - 3 * HOUR, status: Status.Completed, creator: 'test_rival',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    result: {
      by: 'test_rival', team: 'away', home: 0, away: 4, winner: Winner.Away, to: RStatus.Disputed,
      counterBy: 'test_player', counterHome: 4, counterAway: 0, counterWinner: Winner.Home,
    },
    expect: 'WaitingCard showing the COUNTER score 4-0, not the original.',
  },
  {
    id: 'R06', why: 'confirmed with no counter — the plain agreed result. Applies Elo.',
    sport: Sport.Mini5, at: -3 * DAY, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    result: { by: 'test_player', team: 'home', home: 3, away: 1, winner: Winner.Home, to: RStatus.Confirmed },
    expect: 'Green card, "Home team wins", 3-1.',
  },
  {
    id: 'R07', why: 'confirmed AFTER a dispute — the card must show the counter scores, not the originals.',
    sport: Sport.Mini5, at: -4 * DAY, status: Status.Completed, creator: 'test_rival',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    result: {
      by: 'test_rival', team: 'away', home: 9, away: 9, winner: Winner.Draw, to: RStatus.Confirmed,
      counterBy: 'test_player', counterHome: 2, counterAway: 5, counterWinner: Winner.Away,
      viaDisputed: true,
    },
    expect: 'Green card showing 2-5 "Away team wins" — the counter values win.',
  },
  {
    id: 'R08', why: 'abandoned — the two sides never agreed, so ratings fall back to peer reviews only.',
    sport: Sport.Mini5, at: -5 * DAY, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    result: {
      by: 'test_player', team: 'home', home: 7, away: 1, winner: Winner.Home, to: RStatus.Abandoned,
      viaDisputed: true, counterBy: 'test_rival', counterHome: 1, counterAway: 7, counterWinner: Winner.Away,
    },
    expect: 'Amber "Result disputed / Ratings will be based on player reviews only". total_matches went up, wins did not.',
  },
  {
    id: 'R09', why: "winner_side = 'draw' on a confirmed result.",
    sport: Sport.Basketball, at: -6 * DAY, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_mate_c', 'test_rival@away', 'test_mate_b@away', 'test_mate_d@away'],
    result: { by: 'test_player', team: 'home', home: 2, away: 2, winner: Winner.Draw, to: RStatus.Confirmed },
    expect: 'Green card reading "Draw".',
  },

  // ---- the review / rate page --------------------------------------------
  {
    id: 'V01', why: 'A FULL 5-a-side inside the review window — the only shape that produces "+ Review more players (5)".',
    sport: Sport.Mini5, at: -2 * DAY - 6 * HOUR, status: Status.Completed, creator: 'test_player',
    participants: [
      'test_player', 'test_mate_a', 'test_mate_b', 'test_mate_c', 'test_mate_d',
      'test_rival@away', 'test_band_red@away', 'test_band_amber@away', 'test_band_green@away', 'test_band_gold@away',
    ],
    expect: '2 assigned teammates + 2 assigned opponents, then "+ Review more players (5)" for the remaining 2 + 3.',
  },
  {
    id: 'V02', why: 'Completed PAST the 7-day review window — both the UI guard and the DB trigger refuse it.',
    sport: Sport.Mini5, at: -21 * DAY, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    expect: '"Review period ended" and no Rate button on the detail page.',
  },
  {
    id: 'V03', why: 'rating_submitted = true for the hero — the already-finished screen.',
    sport: Sport.Mini5, at: -3 * DAY - 2 * HOUR, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_mate_a', 'test_rival@away', 'test_mate_b@away'],
    ratingSubmittedBy: ['test_player'],
    expect: '"Ratings submitted" and the Rate button is hidden.',
  },
  {
    id: 'V04', why: 'Pre-existing match_ratings by the hero on exactly the players getReviewAssignment will ask about.',
    sport: Sport.Mini5, at: -1 * DAY - 6 * HOUR, status: Status.Completed, creator: 'test_player',
    participants: [
      'test_player', 'test_mate_a', 'test_mate_b', 'test_mate_c',
      'test_rival@away', 'test_band_red@away', 'test_band_amber@away', 'test_band_green@away',
    ],
    prefillHeroReviews: 2,
    expect: 'Two rows arrive pre-filled, green, with the button reading "Update". The seeder computes the assignment with the same PRNG the page uses.',
  },
  {
    id: 'V05', why: 'team_size = 1 (tennis singles) — no teammates to review at all.',
    sport: Sport.Tennis, at: -2 * DAY - 8 * HOUR, status: Status.Completed, creator: 'test_player',
    participants: ['test_player', 'test_rival@away'],
    expect: 'One opponent, no "Your team" section and no "Review more" link.',
  },
];

// --- the hero's friendships -------------------------------------------------

export const FRIENDSHIPS = [
  { requester: 'test_player', addressee: 'test_mate_a', status: 'accepted', why: 'Accepted with the hero as REQUESTER.' },
  { requester: 'test_mate_b', addressee: 'test_player', status: 'accepted', why: 'Accepted with the hero as ADDRESSEE — the other half of listAll\'s mapping.' },
  { requester: 'test_player', addressee: 'test_mate_c', status: 'accepted' },
  { requester: 'test_rival', addressee: 'test_player', status: 'accepted' },
  { requester: 'test_mate_d', addressee: 'test_player', status: 'pending', why: 'Incoming request — Accept / Decline, and the Navbar badge.' },
  { requester: 'test_band_red', addressee: 'test_player', status: 'pending' },
  { requester: 'test_band_amber', addressee: 'test_player', status: 'pending' },
  { requester: 'test_player', addressee: 'test_band_green', status: 'pending', why: 'Outgoing request — shows under "Sent" with a Cancel button.' },
  { requester: 'test_player', addressee: 'test_band_gold', status: 'pending' },
  {
    requester: 'test_player', addressee: 'test_blocked', status: 'blocked', breaker: true,
    why: 'EXPECTED TO BREAK. listAll never queries status=blocked, so getRelation says None, the profile offers "Add Friend", and the INSERT hits UNIQUE(requester_id, addressee_id) → raw 23505 toast.',
  },
];

export const REPORTS = [
  {
    reporter: 'test_player', reported: 'test_reported', reason: 'inappropriate_behavior',
    details: 'Seeded so that reporting this user a second time returns 23505.',
    why: 'The duplicate-report path. user_reports has no SELECT policy, so this row can never be read back from the client.',
  },
  { reporter: 'test_mate_a', reported: 'test_blocked', reason: 'spam_scam', details: null },
  { reporter: 'test_mate_b', reported: 'test_blocked', reason: 'fake_profile', details: 'Profile photo is a stock image.' },
  { reporter: 'test_mate_c', reported: 'test_gate_high', reason: 'other', details: 'Testing the fourth reason value.' },
];

// --- squads (reachable only by typing the URL — MD-14) ----------------------

export const SQUADS = [
  {
    key: 'full', name: 'Sunday Regulars', creator: 'test_player',
    members: ['test_player', 'test_mate_a', 'test_mate_b', 'test_mate_c'],
    why: 'A populated squad. Nothing in the app links here, so open /squads/[id] directly.',
  },
  {
    key: 'empty', name: 'Brand New Squad', creator: 'test_rival', members: [],
    why: 'Zero members — renders "0 members" and an empty list.',
  },
  { key: 'pair', name: 'Padel Duo', creator: 'test_mate_c', members: ['test_mate_c', 'test_mate_d'] },
  { key: 'big', name: 'Thursday Eleven', creator: 'test_mate_a', members: ['test_mate_a', 'test_mate_b', 'test_rival', 'test_band_red', 'test_band_green'] },
];

// --- bookings (no player-side flow exists — MD-13) -------------------------

export const BOOKINGS = [
  {
    venue: 'rich', status: 'pending', bookedBy: 'test_player', field: 'Pitch A',
    startsInMin: +2 * DAY, durationMin: 90, notes: 'Birthday game, need two balls.',
    why: 'The only status that renders Confirm / Decline buttons.',
  },
  { venue: 'rich', status: 'pending', bookedBy: 'test_rival', field: null, startsInMin: +3 * DAY, durationMin: 60, why: 'field_name NULL → the "Field" fallback.' },
  { venue: 'rich', status: 'confirmed', bookedBy: 'test_mate_a', field: 'Court 1', startsInMin: +4 * DAY, durationMin: 90, linkMatch: 'S25', why: 'Confirmed, and linked to a real match via match_id.' },
  { venue: 'rich', status: 'cancelled', bookedBy: 'test_mate_b', field: 'Court 2', startsInMin: -2 * DAY, durationMin: 60, notes: 'Rained off.' },
  { venue: 'rich', status: 'confirmed', bookedBy: null, field: 'Pitch B', startsInMin: +5 * DAY, durationMin: 70, why: 'booked_by NULL → no "Booked by" line.' },
  { venue: 'double_a', status: 'pending', bookedBy: 'test_player', field: 'Court 1', startsInMin: +2 * DAY, durationMin: 60, why: 'Invisible in the UI because its owner trips the getIdByOwner .single() break.' },
  { venue: 'crete', status: 'confirmed', bookedBy: 'test_mate_c', field: 'North Field', startsInMin: +6 * DAY, durationMin: 90 },
];

// --- notifications for the hero --------------------------------------------
//
// `ageMin` spaces them out so formatDistanceToNow reads sensibly and the
// 50-row cut is deterministic. Padded to 55+ by build-history.

export const NOTIFICATIONS = [
  { type: 'friend_request', title: 'New friend request', body: 'test_mate_d wants to be your friend', from: 'test_mate_d', read: false, ageMin: 20, why: 'Routes to /friends.' },
  { type: 'friend_accepted', title: 'Friend request accepted', body: 'test_mate_a accepted your request', from: 'test_mate_a', read: false, ageMin: 90 },
  { type: 'match_invite', title: 'Match invitation', body: 'test_rival invited you to a private match', match: 'S21', withCode: true, read: false, ageMin: 150, why: 'Carries data.invite_code, so the link auto-verifies the code gate.' },
  { type: 'match_invite', title: 'Match invitation', body: 'test_mate_a invited you', match: 'S01', read: true, ageMin: 400 },
  { type: 'match_completed', title: 'Match finished', body: 'Rate the players you played with', match: 'R01', read: false, ageMin: 240, why: 'The Trophy icon, routes to the match.' },
  { type: 'match_happened_check', title: 'Did this match happen?', body: 'Confirm the result so ratings can be applied', match: 'S16', read: false, ageMin: 300 },
  { type: 'result_disputed', title: 'Result disputed', body: 'test_rival disputed the score you submitted', match: 'R04', read: false, ageMin: 330, breaker: true, why: 'EXPECTED TO BREAK. No entry in the icon/route table, so it falls through to a grey Share2 icon and clicking it does nothing (MD-06).' },
  { type: 'rate_players', title: 'Rate your teammates', body: 'Reviews close 7 days after kickoff', match: 'V01', read: false, ageMin: 360, why: 'LEGACY type. Nothing emits it any more but live rows still use it, so the page keeps the branch — it routes to /matches/[id]/rate.' },
  { type: 'match_completed', title: 'Match finished', body: null, match: 'R06', read: true, ageMin: 500, why: 'body = NULL.' },
  { type: 'match_invite', title: 'Match invitation', body: 'A match in an unrecognised sport', match: 'S30', unknownSport: true, read: true, ageMin: 560, why: 'data.sport is not a real SportType → the 🏅 emoji fallback.' },
  { type: 'match_completed', title: 'Match finished', body: 'This one has no data payload at all', nullData: true, read: false, ageMin: 620, breaker: true, why: 'EXPECTED TO BREAK. data = NULL means no match_id, so the row computes a null target and clicking does nothing.' },
];

// --- rating calibration -----------------------------------------------------
//
// Written LAST, and only to player_ratings.rating. peer_rating, elo_rating,
// elo_applied, rating_count, total_matches and wins stay organic, because
// rating_count drives the blend weight in both triggers and wins is rendered
// verbatim by RatingsCard.
//
// Why this is necessary at all: once elo_applied is true the combined rating
// is 0.4*elo + 0.6*peer, and Elo moves by only 0.8/sqrt(team_size) per match
// with shrinking gains. Even a perfect peer_rating of 10 caps the combined
// value near 6.9, so the gold band (>= 8) is unreachable organically.

export const CALIBRATION = [
  { slug: 'test_band_red', sport: Sport.Mini5, rating: 3.2, why: 'getRatingColor < 4 → red.' },
  { slug: 'test_band_amber', sport: Sport.Mini5, rating: 5.4, why: '< 6 → amber.' },
  { slug: 'test_band_green', sport: Sport.Padel, rating: 7.1, why: '< 8 → green.' },
  { slug: 'test_band_gold', sport: Sport.Padel, rating: 8.6, why: '>= 8 → gold.' },
  { slug: 'test_gate_low', sport: Sport.Mini5, rating: 1.8, why: 'Blocked by S22 (min_rating 4.0).' },
  { slug: 'test_gate_high', sport: Sport.Tennis, rating: 9.4, why: 'Blocked by S23 (max_rating 6.0).' },
  { slug: 'test_player', sport: Sport.Mini5, rating: 6.5, why: 'Passes S22, blocked by S23.' },
  { slug: 'test_player', sport: Sport.Padel, rating: 4.1, why: 'A second colour band on the hero\'s own profile.' },
];

/**
 * Mirrors MATCHES_TO_UNLOCK_RATING in
 * web/features/profile/components/RatingsCard.tsx.
 */
export const MATCHES_TO_UNLOCK_RATING = 5;

/**
 * RatingsCard unlocks a sport at MATCHES_TO_UNLOCK_RATING played matches,
 * counted from listConfirmedForCounting (participant status='confirmed' AND
 * the match is not cancelled AND isMatchPast) — NOT from
 * player_ratings.total_matches. So the hero needs real past matches in each
 * sport, and the seeder tops up whatever the scenarios do not already supply.
 *
 * Every CALIBRATION target gets the same treatment at the 5-match threshold,
 * otherwise its colour band would never render. Basketball below is the one
 * deliberate exception: it must stay under 5 to keep one LOCKED row on the
 * hero's own profile.
 */
export const HERO_UNLOCK = [
  { sport: Sport.Mini5, pastMatches: 7, why: 'Unlocked: shows the numeric rating.' },
  { sport: Sport.Padel, pastMatches: 6, why: 'Unlocked, different colour band.' },
  { sport: Sport.Basketball, pastMatches: 3, why: 'LOCKED: shows "3 / 5" and "2 more matches to go".' },
];

/** test_noratings must end up with no player_ratings rows at all. */
export const NO_RATINGS_SLUG = 'test_noratings';

// --- bulk filler ------------------------------------------------------------

export const FILLER = {
  /** Kept small so the default landing feed stays responsive despite MD-18. */
  upcoming: 42,
  /** The bulk lives in History, where the no-limit fetch is expected to be slow. */
  past: 150,
  /** Matches inserted at a genuine future time so cron.schedule really runs. */
  cronCanaries: 3,
  /** Reviews are only seeded on past filler matches inside the review window. */
  reviewsOnPastMatches: 40,
};
