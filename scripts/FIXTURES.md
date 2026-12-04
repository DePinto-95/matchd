# Test fixtures

What the seeder creates, and which screen each fixture exists to prove.

Every scenario match has its fixture ID in its **title** — `[S08] Friday night
football` — so you can find any of them by typing the ID into `/discover`. The
seeder also prints a `fixtureId → /matches/<uuid>` table when it finishes.

```bash
npm run seed:status                  # read-only: what is seeded right now
npm run seed                         # add the fixtures (~3-6 min)
npm run seed -- --reset              # remove the existing seed, then seed again
npm run seed -- --include-breakers   # also seed the EXPECTED TO BREAK fixtures
npm run seed:down                    # remove the seeded data, keep everything else
```

No env switching: the fixtures go into **the same project the app already
uses**, so they appear in the running dev server with no restart.

Fixtures marked **EXPECTED TO BREAK** reproduce known bugs. They are excluded
unless you pass `--include-breakers`. When one of them misbehaves, that is the
point — it is not the seeder being wrong.

---

## Removing it all

```bash
npm run seed:down
```

Your own account and data are **not** touched. Every seeded row is deleted by
id, read from the `seed_registry` table that `supabase/seed_registry.sql`
creates — never by table. Teardown then re-counts all 14 tables and fails
loudly if any row that existed before seeding has gone missing.

Three things teardown reports that are worth reading:

- **Your own matches that a seeded account joined.** Removing the seeded
  participant fires `update_match_player_count`'s DELETE branch, which forces
  `status = 'open'` unconditionally. Teardown snapshots those matches first and
  restores their status at the end, so a `completed` match of yours stays
  `completed`.
- **Results a seeded account submitted on one of your matches.**
  `match_results.submitted_by` is `NOT NULL` with no `ON DELETE` action, so
  such a row blocks deleting the account. Teardown deletes those result rows
  and names the matches. There is no way around it.
- **The two nightly pg_cron jobs**, which are paused for the life of the seed
  (`auto-resolve-stale-results` would otherwise flip stale results to
  `confirmed` overnight, firing Elo and overwriting the calibrated ratings).
  They are backed up into `seed_registry` and restored on teardown.

### Recovering without a registry

If `seed_registry` is dropped, or a seed crashes before recording itself,
`npm run seed:sweep` re-identifies seeded accounts by email domain and
re-registers their venues and matches before tearing down.

Its blind spot is the deliberate `creator_id = NULL` fixture, which has no
owner to trace. Sweep **reports** ownerless matches rather than deleting them —
a title-pattern guess could match a match you created yourself.

---

## Accounts

Password for **every** account: whatever `SEED_PASSWORD` is set to in
`scripts/.env.seed.local` (default `Test1234!`). Emails are
`<username>@<SEED_EMAIL_DOMAIN>`, default `@seed.matchd.test` — a reserved TLD,
so no mail can ever leave.

| Username | What it is for |
|---|---|
| `test_player` | **Start here.** The hero. Friends in all four states, 58 notifications, matches in every state, two unlocked rating bands and one locked. |
| `test_rival` | The mirror account. Log in as this one to see the *other* side of every result dispute, friend request and invite. |
| `test_mate_a` … `test_mate_d` | The hero's regular teammates. `test_mate_d` is the one profile with a `data:` URI avatar instead of a storage object. |
| `test_newbie` | Every empty state at once: no avatar, no `full_name`, no bio, no location, no friends, no matches, no notifications, no ratings. |
| `test_noratings` | Has matches but **zero** `player_ratings` rows, so `RatingsCard` renders nothing at all rather than an empty card. |
| `test_band_red` / `_amber` / `_green` / `_gold` | One per `getRatingColor` band (< 4, < 6, < 8, >= 8). |
| `test_gate_low` | Rating 1.8 — blocked by S22's `min_rating`. |
| `test_gate_high` | Rating 9.4 — blocked by S23's `max_rating`. |
| `test_blocked` | **EXPECTED TO BREAK.** A `blocked` friendship with the hero. |
| `test_reported` | Already reported by the hero, so reporting again returns `23505`. |
| `test_reset` | The **only** account on a real, deliverable address (`SEED_REAL_EMAIL`). Use it for the password-reset flow. Resetting it does not change anyone else's password. |
| `test_venue` | Venue owner, one venue, bookings in all three statuses. |
| `test_venue_empty` | Venue account with **no** `venues` row → "No bookings yet". |
| `test_venue_double` | **EXPECTED TO BREAK.** Owns two venues. |
| `test_venue_c` … `_g` | Five more venue owners, one venue each. |
| ~126 filler players | Random names, mixed avatar/bio/location nulls. They populate the feed, player search and the review graph. The hero is deliberately **excluded** from every filler match so his per-sport played counts stay exactly as designed. |

---

## Match statuses

| ID | Proves |
|---|---|
| S01 | The happy path. Open, upcoming, not full — the only state with a working Join button. |
| S02 | `status = full` **and the hero is in it**, so it stays visible on `/`. |
| S03 | `status = full` and the hero is **not** in it → `filterVisibleMatches` hides it from the feed entirely. Reachable only by URL. |
| S04 | `in_progress`. Nothing in the app ever sets this (MD-25), so it can only be seeded. Red "IN PROGRESS" badge, excluded from the upcoming feed. |
| S05 | Completed, inside the review window, no result row. Report Result + Rate Players both available. |
| S06 | `cancelled`. Gone from the upcoming feed but still listed under Recent Matches on `/profile` (MD-11). |

## Occupancy and held spots

| ID | Proves |
|---|---|
| S08 | DB `status` is `open` but `extra_spots` push occupancy to `max_players`, so the UI reads **FULL** while the column disagrees. |
| S09 | Over-booked — occupancy 9 against `max_players` 4. `spotsLeft` goes negative, `emptySlots` clamps to 0. |
| S10 | A team filled **entirely** by `extra_spots_opponent` holds, with no participant rows on it. Its Join button is disabled and labelled Full. |
| S11 | Participants with `status` `waitlist` and `cancelled`. The CHECK allows them and nothing filters them out of occupancy or the team panels — but `getReviewAssignment` and `notify_match_completion` both skip them. |
| S12 | A participant with `team_id = NULL`. In `match_participants`, in neither team panel, and silently skipped by the Elo loop's INNER JOIN on `match_teams`. |
| S13 | `current_players` stored as 2 against a derived occupancy of 9 — the counter-drift case. The UI trusts the rows. |

## Time edges

| ID | Proves |
|---|---|
| S14 | `scheduled_at` is past but `scheduled_at + duration` is not. Past to the feed query, **not** past to `isMatchPast` — so it is in History yet still offers Join/Leave and shows no result section. |
| S16 | A past, still-`open` match **created by the hero** — the only route to `MatchHappenedPrompt`. **ONE-SHOT:** answering it consumes the fixture. |
| S17 | A past match with `rating_notifications_sent = false`. **ONE-SHOT:** opening it fires the `notify_match_completion` RPC, so check `/notifications` afterwards for a brand-new row. Every other past match has the flag set so browsing does not spray notifications. |
| S18 | `confirmation_sent_at` set to now — what `auto_cleanup_unconfirmed_matches` keys on. Only interesting if you re-enable that nightly job. |

## Private matches

| ID | Proves |
|---|---|
| S19 | Valid `invite_code` `MD7K2A`. Only an "Enter Invite Code" button until it is entered; wrong codes toast; lower case works. |
| S20 | **EXPECTED TO BREAK.** `is_private` with `invite_code = NULL`, so `verifyCode` can never succeed and the match is permanently unjoinable. |
| S21 | Reached from `/notifications`, not by URL. The `match_invite` row carries `data.invite_code`, so the link lands with `?code=` and the gate is already satisfied. |

## Rating gates

| ID | Proves |
|---|---|
| S22 | `min_rating = 4.0`. As `test_gate_low` (1.8): refused. As the hero (6.5): joins. |
| S23 | `max_rating = 6.0`. The hero is refused for being too **good** — the less obvious half of the gate. |
| S24 | `min_rating = 2.0` in a sport the hero has no `player_ratings` row for, so `getForSport` returns `DEFAULT_RATING` 2.0 and he scrapes in. Raise it above 2.0 and brand-new players are locked out of the sport entirely. |

## Match shape oddities

| ID | Proves |
|---|---|
| S25 | `venue_id` set — the create wizard never does this (MD-13). Cards show the venue name instead of `location_name`, and the creator card gains a `/venues/[id]` link. |
| S26 | `price_per_player = 7.50` — also unreachable from the wizard (MD-17). Amber price instead of the green "Free". |
| S28 | `creator_id = NULL`, as `ON DELETE SET NULL` leaves it. No "Created by" row at all. |
| S29 | **EXPECTED TO BREAK.** No `match_teams` rows — the partial create from a failure between the two inserts (MD-19). No Teams card, `myTeamSide` is null, and the result flow can never work out whose turn it is. |
| S30 | `sport = 'other'` → the `SPORTS` fallback, grey strip and 🏅. |

## The nine result states

`match_results` is `UNIQUE(match_id)`, so each state needs its own match. Open
each as **`test_player`** and then again as **`test_rival`** — most of them
render differently depending on which side you are.

| ID | State | As the hero |
|---|---|---|
| R01 | no row | "Report Result" |
| R02 | `submitted` by my team | WaitingCard showing 4-2 |
| R03 | `submitted` by the other team | "Other team reported" + Accept / Dispute |
| R04 | `disputed`, I submitted first | "Other team disputes" + Reject / Accept counter |
| R05 | `disputed`, I am the disputer | WaitingCard showing the **counter** 4-0 |
| R06 | `confirmed`, no counter | Green card, "Home team wins", 3-1 |
| R07 | `confirmed` **after** a dispute | Green card showing the **counter** 2-5, "Away team wins" |
| R08 | `abandoned` | Amber "Result disputed / ratings from reviews only". `total_matches` went up, `wins` did not. |
| R09 | `confirmed`, `winner_side = draw` | Green card reading "Draw" |

## The rate page

| ID | Proves |
|---|---|
| V01 | A full 5-a-side — the only shape that produces **"+ Review more players (5)"**. 2 assigned teammates + 2 assigned opponents, 2 + 3 extra. |
| V02 | 21 days old, so **past the 7-day review window**. "Review period ended", no Rate button, and the `enforce_review_deadline` trigger would refuse the insert anyway. |
| V03 | `rating_submitted = true` for the hero → "Ratings submitted". |
| V04 | Two reviews already submitted, pre-filled and green with the button reading "Update". The seeder computes `getReviewAssignment` with the *same* PRNG the page uses, so the pre-fill lands on players the page actually asks about. |
| V05 | `team_size = 1` (tennis singles) → one opponent, no "Your team" section, no "Review more" link. |

## pg_cron canaries

| ID | Proves |
|---|---|
| CRON1-3 | The only matches inserted at a **genuine** future time, so `schedule_match_notification` really calls `cron.schedule`. They kick off ~20-40 minutes after seeding and last 10 minutes; when one ends, `handle_match_completion` should fire and notify its participants. If these three failed to insert, `pg_cron` is not enabled. |

Every other match is inserted at the **anchor** (`now - 25h`) and re-timed
afterwards, which is what keeps `cron.schedule` out of the bulk insert and
keeps `enforce_review_deadline` happy for every seeded review.

---

## Friendships, reports, squads

As the hero, `/friends` shows 4 accepted (two with him as requester, two as
addressee — both halves of `listAll`'s mapping), 3 incoming requests with
Accept/Decline, and 2 outgoing with Cancel.

- **`test_blocked`** — **EXPECTED TO BREAK.** `friendService.listAll` only ever
  queries `accepted` and `pending`, so a `blocked` row is invisible,
  `getRelation` reports `None`, the profile offers "Add Friend", and the INSERT
  then violates `UNIQUE(requester_id, addressee_id)` and surfaces a raw `23505`
  in a toast.
- **`test_reported`** — report them again from `/players/<id>` to get "You've
  already reported this user." `user_reports` has no SELECT policy, so the
  existing row can never be read back from the client.
- **Squads** are reachable only by typing `/squads/<id>` (MD-14). Four exist,
  including "Brand New Squad" with zero members.

## Notifications

58 rows for the hero against `notificationService.list`'s `limit 50`, so eight
are unreachable from the UI by design. All seven types appear, including the
legacy **`rate_players`** (nothing emits it any more, but live rows still use
it, so the page keeps the branch).

- **`result_disputed`** — **EXPECTED TO BREAK.** No entry in the icon/route
  table, so it falls through to a grey `Share2` and clicking does nothing (MD-06).
- A `match_completed` row with **`data = null`** — **EXPECTED TO BREAK.** No
  `match_id`, so the target is null and the click is dead.
- A `match_invite` whose `data.sport` is `underwater_hockey` → the 🏅 fallback.
- One row with `body = null`, and a mix of read and unread (the `Mail`
  "mark unread" corner button only appears on read rows).

## Venues and bookings

| Fixture | Proves |
|---|---|
| `rich` (Arena North) | Every optional block populated: cover, logo, verified tick, description, phone, email, 4 sports, 5 amenities. |
| `bare` (Seaside Padel) | Every optional block absent. `sports` and `amenities` are `'{}'`, **not NULL** — so neither section renders. |
| `nullsports` (Olympia Indoor) | **EXPECTED TO BREAK.** `sports = NULL`. `/venues/[id]` reads `venue.sports.length` with no null guard and throws. `amenities` *is* guarded, which is what makes the asymmetry worth seeing. |
| `double_a` / `double_b` | **EXPECTED TO BREAK.** Two venues on one owner. `venueService.getIdByOwner` uses `.single()`, which errors — and the failure is **silent**: the dashboard renders the same "No bookings yet" as an owner with no venue at all. |

As `test_venue`, `/venues/dashboard` lists five bookings: one `pending` with
Confirm/Decline, one with `field_name = NULL` (the "Field" fallback), one
`confirmed` linked to a real match, one `cancelled`, and one with
`booked_by = NULL` (no "Booked by" line). As a player, the same URL shows the
account-type block.

---

## Ratings

`RatingsCard` only **shows** a rating once that sport has 5 played matches,
counted from `listConfirmedForCounting` (participant `confirmed` + match not
cancelled + `isMatchPast`) — **not** from `player_ratings.total_matches`. So
every calibrated player also gets real past matches behind the number.

On the hero's `/profile`: mini football 5v5 and padel are unlocked with
colour-coded numbers, and basketball is **locked** at `3 / 5` with "2 more
matches to go".

`peer_rating`, `elo_rating`, `elo_applied`, `rating_count`, `total_matches` and
`wins` are all computed by the real DB triggers from real reviews and real
confirmed results. Only `player_ratings.rating` is overwritten, for eight named
players, and only because the bands are not organically reachable: once
`elo_applied` is true the combined rating is `0.4·elo + 0.6·peer`, and Elo moves
by just `0.8/√team_size` per match with shrinking gains — so even a perfect
`peer_rating` of 10 caps the combined value near 6.9 and the gold band can never
happen on its own.

**This is fragile on purpose.** Rating a calibrated player through the UI will
move them out of their band, because the trigger recomputes the blend. That is
correct behaviour. Re-run `npm run seed -- --reset` to restore the bands.

---

## Things that will look broken but are not

- **The History feed takes 1-3 seconds.** `matchService.list` has no `.limit()`
  (MD-18) and embeds nested participants and profiles, so the past view fetches
  ~150 matches with ~1,500 nested profile objects in one response. That is the
  ticket showing itself at scale.
- **Searching `a,b` in `/discover` returns nothing.** MD-05 — the search term is
  interpolated raw, so `,` `(` `)` and `.` break it.
- **Venue accounts show up in "Find People".** MD-28 — `profileService.search`
  has no `account_type` filter.
- **Cancelled matches appear under Recent Matches.** MD-11 —
  `listMatchHistory` filters on neither status nor date.
- **A free Supabase project pauses after 7 days of inactivity.** The first
  `npm run dev` after a quiet week will look completely broken for a minute or
  two while it wakes.
