/**
 * Deterministic randomness and the data pools.
 *
 * Nothing in the seeder calls Math.random(). Every draw comes from a named
 * sub-stream seeded off SEED, so (a) two runs produce byte-identical fixture
 * content and (b) adding a phase does not reshuffle the phases before it.
 *
 * hashString / mulberry32 / seededShuffle are copied VERBATIM from
 * web/lib/reviewAssignment.ts. That is deliberate, not laziness: it lets
 * getReviewAssignment() below reproduce exactly which players the rate page
 * will ask a given user about, so the seeder can pre-fill reviews on those
 * players and not on ones the page never shows.
 */

export const SEED = 'matchd-v1';

// ---------------------------------------------------------------------------
//  PRNG — verbatim from web/lib/reviewAssignment.ts
// ---------------------------------------------------------------------------

/** xmur3 string hash → 32-bit seed */
export function hashString(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return (h ^ (h >>> 16)) >>> 0;
}

/** mulberry32 PRNG */
export function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle(arr, seed) {
  const rng = mulberry32(hashString(seed));
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------------------
//  Named streams
// ---------------------------------------------------------------------------

const streams = new Map();

/**
 * A stable generator for one named concern. rng('users') always produces the
 * same sequence regardless of what other streams have been drawn from.
 */
export function rng(name) {
  if (!streams.has(name)) streams.set(name, mulberry32(hashString(`${SEED}:${name}`)));
  return streams.get(name);
}

/** Integer in [min, max] inclusive. */
export const intRange = (r, min, max) => min + Math.floor(r() * (max - min + 1));

/** One element. */
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

/** n distinct elements (or all of them, if n is larger than the array). */
export function pickMany(r, arr, n) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, Math.min(n, a.length));
}

/** True with probability p. */
export const chance = (r, p) => r() < p;

/** [{ value, weight }] → value */
export function weighted(r, options) {
  const total = options.reduce((s, o) => s + o.weight, 0);
  let roll = r() * total;
  for (const o of options) {
    roll -= o.weight;
    if (roll <= 0) return o.value;
  }
  return options[options.length - 1].value;
}

/**
 * A 6-char A–Z0–9 invite code. matches.invite_code is UNIQUE, so a monotonic
 * counter is folded in rather than trusting 36^6 not to collide.
 */
let codeCounter = 0;
export function inviteCode(r) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I/O/0/1
  let out = '';
  for (let i = 0; i < 4; i++) out += alphabet[Math.floor(r() * alphabet.length)];
  return out + (codeCounter++).toString(36).toUpperCase().padStart(2, '0').slice(-2);
}

// ---------------------------------------------------------------------------
//  getReviewAssignment — a faithful port of web/lib/reviewAssignment.ts
// ---------------------------------------------------------------------------

const MAX_PER_SIDE = 2;

export function reviewSideCount(available) {
  if (available <= 0) return 0;
  return Math.min(MAX_PER_SIDE, Math.round(available / 2));
}

/**
 * Which players `myId` will be asked to review. Must stay in lockstep with
 * web/lib/reviewAssignment.ts — participants are {player_id, team_id, status}.
 */
export function getReviewAssignment(participants, myId, myTeamId, matchId) {
  const confirmed = participants.filter((p) => p.status === 'confirmed');

  const myTeamAll = seededShuffle(
    confirmed
      .filter((p) => p.team_id === myTeamId)
      .sort((a, b) => a.player_id.localeCompare(b.player_id)),
    matchId + ':team'
  );
  const oppAll = seededShuffle(
    confirmed
      .filter((p) => p.team_id !== myTeamId)
      .sort((a, b) => a.player_id.localeCompare(b.player_id)),
    matchId + ':opp'
  );

  const n = myTeamAll.length;
  const m = oppAll.length;
  const myPos = Math.max(0, myTeamAll.findIndex((p) => p.player_id === myId));

  const kTeam = reviewSideCount(n - 1);
  const kOpp = reviewSideCount(m);

  const assignedTeammates = [];
  for (let step = 1; assignedTeammates.length < kTeam && step < n; step++) {
    assignedTeammates.push(myTeamAll[(myPos + step) % n]);
  }

  const assignedOpponents = [];
  for (let step = 0; assignedOpponents.length < kOpp && step < m; step++) {
    assignedOpponents.push(oppAll[(myPos + step) % m]);
  }

  const assignedTeamIds = new Set(assignedTeammates.map((p) => p.player_id));
  const assignedOppIds = new Set(assignedOpponents.map((p) => p.player_id));

  return {
    assignedTeammates,
    assignedOpponents,
    extraTeammates: myTeamAll.filter(
      (p) => p.player_id !== myId && !assignedTeamIds.has(p.player_id)
    ),
    extraOpponents: oppAll.filter((p) => !assignedOppIds.has(p.player_id)),
  };
}

// ---------------------------------------------------------------------------
//  Data pools
// ---------------------------------------------------------------------------

export const FIRST_NAMES = [
  'Sotiris', 'Nikos', 'Giorgos', 'Dimitris', 'Kostas', 'Yiannis', 'Panos', 'Vasilis',
  'Thanasis', 'Christos', 'Alexis', 'Stelios', 'Petros', 'Manos', 'Lefteris', 'Andreas',
  'Maria', 'Eleni', 'Katerina', 'Sofia', 'Anna', 'Dimitra', 'Ioanna', 'Chryssa',
  'Marco', 'Luca', 'Matteo', 'Pablo', 'Diego', 'Javier', 'Hugo', 'Bruno',
  'Liam', 'Noah', 'Oliver', 'Ethan', 'Mason', 'Logan', 'Jack', 'Finn',
  'Amelia', 'Olivia', 'Isla', 'Mia', 'Freya', 'Nora', 'Lena', 'Zoe',
  'Omar', 'Karim', 'Youssef', 'Tariq', 'Amir', 'Rami', 'Sami', 'Adil',
  'Kwame', 'Chidi', 'Thabo', 'Kofi', 'Juma', 'Tunde',
];

export const SURNAMES = [
  'Papadopoulos', 'Nikolaidis', 'Georgiou', 'Vlachos', 'Antoniou', 'Christou',
  'Dimitriou', 'Karagiannis', 'Makris', 'Pappas', 'Samaras', 'Tsiolis',
  'Rossi', 'Ferrari', 'Esposito', 'Garcia', 'Martinez', 'Lopez', 'Silva', 'Costa',
  'Smith', 'Jones', 'Taylor', 'Brown', 'Wilson', 'Clarke', 'Hughes', 'Walsh',
  'Novak', 'Kowalski', 'Horvat', 'Petrov', 'Ivanov', 'Popescu',
  'Haddad', 'Khalil', 'Nasser', 'Farouk', 'Mensah', 'Okafor',
];

export const CITIES = [
  'Athens', 'Thessaloniki', 'Patra', 'Heraklion', 'Larissa', 'Volos', 'Ioannina',
  'Chania', 'Rhodes', 'Kalamata', 'Kavala', 'Serres', 'Corfu', 'Trikala',
  'Piraeus', 'Glyfada', 'Marousi', 'Kallithea', 'Nea Smyrni', 'Peristeri',
  'Chalandri', 'Kifisia', 'Alimos', 'Voula',
];

export const VENUE_PREFIX = [
  'Arena', 'Sportpark', 'Athletic Club', 'Playground', 'Stadium', 'Dome',
  'Courts', 'Fields', 'Centre', 'Academy', 'Complex', 'Park',
];

export const MATCH_TITLES = [
  'Friday night football', 'Sunday morning kickabout', 'Midweek 5-a-side',
  'Casual padel doubles', 'Competitive tennis singles', 'Basketball pickup',
  'Beach volleyball session', 'After-work football', 'Early birds 8v8',
  'Lunchtime padel', 'Weekend league warmup', 'Rooftop basketball',
  'Derby rematch', 'Newcomers welcome', 'Fast-paced futsal',
  'Open court tennis', 'Sunset volleyball', 'Office rivals',
  'Pre-season friendly', 'Bring a friend night', 'Rainy day indoor',
  'Local legends', 'Neighbourhood cup', 'Quick game before dinner',
  'Saturday showdown', 'Beginners hour', 'Advanced players only',
  'Mixed ability football', 'Three courts booked', 'Last spot going',
];

export const AMENITIES = [
  'Parking', 'Showers', 'Changing rooms', 'Floodlights', 'Cafe', 'Bar',
  'Equipment rental', 'Lockers', 'Indoor courts', 'Spectator seating',
  'Wheelchair access', 'Wifi', 'Vending machines', 'First aid',
];

export const BIOS = [
  'Left winger, decent cross, terrible finishing.',
  'Played semi-pro years ago. Now mostly here for the post-match food.',
  'Goalkeeper. Will play outfield if nobody else wants to go in net.',
  'New in town, looking for a regular game.',
  'Padel convert. Still bad at the walls.',
  'Weekend warrior. Two knees, one good.',
  'Captain of absolutely nothing.',
  'I run a lot and pass rarely. Working on it.',
  'Tennis three times a week, football when my legs allow.',
  'Here for the cardio, staying for the banter.',
  'Centre back. I will not dribble past anyone, ever.',
  'Basketball mostly. Can shoot, cannot jump.',
  'Volleyball setter, happy to play any position.',
  'Just moved back after five years abroad.',
  'Coach on weekdays, player on weekends.',
  'Always early, always last to leave.',
  'Will bring the ball if someone brings the bibs.',
  'Prefer small-sided games. Less running, more touches.',
  'Reliable. I show up even when it rains.',
  'Trying to get back in shape, be gentle.',
];

export const REVIEW_COMMENTS = [
  'Great attitude, easy to play with.',
  'Showed up on time and brought the bibs.',
  'Very physical but fair.',
  'Technically strong, needs to pass more.',
  'Carried the team honestly.',
  'Quiet but reliable.',
  'Good communicator, organised the defence.',
  'A bit rough in the tackle.',
  'Fun to play against.',
  'Left early without saying anything.',
  'Clearly better than the rest of us.',
  'Solid in goal, great reflexes.',
  'Needs to work on fitness but good touch.',
  'Would happily play with again.',
  'Argued a lot about the score.',
  'Welcomed the new players, nice one.',
];

export const FIELD_NAMES = [
  'Court 1', 'Court 2', 'Pitch A', 'Pitch B', 'Indoor 3', 'Centre Court',
  'North Field', 'South Field',
];
