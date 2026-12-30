# MatchD — Ticket Backlog

Generated from a full code review of `web/` (pages, stores, hooks, components, Supabase SQL) on 2026-07-18.
Priorities: **P1** = bug / broken behavior, **P2** = missing feature that blocks a real flow, **P3** = improvement / cleanup.

**Closing a ticket:** when it is fixed, strike through its heading (`### ~~MD-xx · title~~ — ✅ Fixed`) and add a **Done:** line. Don't delete it. Struck tickets are still waiting for the owner to verify them, and are removed only after that.

> **Note (2026-10-28):** `web/` was restructured — feature folders under
> `web/features/`, a data-access layer in `shared/services/`, one enum per file
> in `shared/enums/`, and the schema captured into `supabase/migrations/`. File
> paths in older tickets may be stale; see `CLAUDE.md` for the current layout.
> Closed as part of that work: MD-09, MD-10, MD-12, MD-22, MD-23.
> **MD-32** is the verification checklist for that work and should be worked
> through before anything is built on top of it.
> Still open and now easier to fix, because the queries live in one place:
> **MD-05** (unescaped PostgREST `.or()` search term — now a one-line fix in
> `profileService.search`), **MD-19** (swallowed Supabase errors) and **MD-20**
> (non-atomic squad-spot adjustments — every flow now goes through
> `participantService`, so moving them into a single RPC is a contained change).

> **Note (2026-12-05):** the first browser QA pass over MD-32 filed
> **MD-36 – MD-60**, plus the 🔍 suspected **MD-61 – MD-63** for what it could not reach. Fix these before starting new features. Start with
> **MD-36** (realtime), because several others are made worse by it.

---

## P1 — Bugs

### MD-32 · Verify the restructure — nothing has been run in a browser yet

**Do this before building anything new on top.** The 2026-10-28 restructure moved every page's state and queries. It passes `tsc --noEmit` and `next build`, but **no flow has been exercised in a browser**, and there is no test suite to catch a regression. This ticket is the checklist — tick items off and delete the ticket once it is clean.

Each item names what specifically changed, so if something misbehaves you know where to look.

**The seeded fixtures are now the fastest way to work through section C.**
`npm run seed` adds a fixture for every branch below to the existing project,
with real logins for both sides of each two-sided flow — see
`scripts/FIXTURES.md`, and `npm run seed:down` removes all of it again without
touching your own data.

That does *not* settle the `[RECONSTRUCTED]` question at the bottom of this
ticket, which still needs `supabase/schema_full.sql` applied to a genuinely
empty project — the only real test that the reconstructed sections of
`0000_baseline_schema.sql` are complete. Seeding an already-working project
exercises the triggers and policies but cannot prove the DDL is reproducible.

Note the boundary check in section A now has a third expected hit:
`scripts/seed/` is allowed a service_role key. It is outside `web/` and
`shared/`, so the command in CLAUDE.md does not pick it up — but do not
"fix" it if you widen the grep.

**2026-12-05 QA pass:**
- §A and most of §C were run in headless Chromium by five parallel agents against the seeded fixtures.
- Ticked items passed.
- Failures link to their new ticket (MD-36 – MD-60).
- Items still unticked were not testable by agents and need a human.

#### A · Commands

- [x] `npm install` from the **repo root** (npm workspaces — not from `web/`)
- [x] `cd web && npx tsc --noEmit` — must be silent
- [x] `cd web && npm run build` — must say "Compiled successfully"
- [x] Boundary check returns **only** `web/proxy.ts` and `web/app/auth/callback/route.ts` — the command is in CLAUDE.md under "Frontend vs backend"
- [x] `cd web && npm run dev` starts with no console errors

#### B · Database

Still open after the QA pass, which could not touch SQL. Tracked as **MD-63**.


- [x] Run the five `SELECT DISTINCT` queries at the top of `supabase/migrations/0001_constrain_enum_columns.sql` — *done 2026-10-28: `match_participants.status` = confirmed, `friendships.status` = accepted, `bookings` empty, `notifications.type` = match_happened_check / rate_players / match_completed. All allowed, nothing blocking.*
- [ ] `SELECT DISTINCT reason FROM user_reports;` — the one query not yet run. If it errors with "relation does not exist", the table must be created from the baseline **before** applying `0001`, because `0001` alters it. Check with `SELECT to_regclass('public.user_reports');` — null means missing.
- [ ] Apply `supabase/migrations/0001_constrain_enum_columns.sql` in the SQL editor. **Do not run `0000_baseline_schema.sql`** — it builds a schema from scratch and these tables already exist.
- [ ] Confirm the five constraints landed:
  ```sql
  SELECT conname, conrelid::regclass FROM pg_constraint
  WHERE conname LIKE '%_status_check'
     OR conname IN ('notifications_type_check', 'user_reports_reason_check');
  ```
- [ ] Diff `0000_baseline_schema.sql` against the real schema and delete the `[RECONSTRUCTED]` markers. `user_reports`, three `match_participants` columns, `matches.rating_notifications_sent`, the `adjust_match_player_count` RPC, most RLS policies and the avatars bucket were rebuilt from the TypeScript, not copied from SQL — they are unconfirmed until this is done. Dump with `supabase db dump --schema public -f live_schema.sql`.

#### C · Flows (needs two accounts)

**Auth** — `authService` / `profileService` replaced the direct `supabase.auth` calls
- [ ] Register; a `profiles` row appears with the right `account_type` — *needs a human with a real address: **MD-61***
- [x] Log out, log back in
- [ ] Forgot password → email link → set new password → redirected to login — *needs a human (real inbox): **MD-62***
- [ ] Click a reset link **while already logged in** — known bug MD-08, expected to fail. Confirm it is no worse than before.

**Profile** — split into `features/profile/`, storage moved to `storageService`
- [x] Upload an avatar; it appears in the header *and* the Navbar — *but a re-upload stays stale for up to an hour: MD-47*
- [x] Remove the photo from the ⋮ menu; falls back to the default silhouette
- [x] Edit name / username / bio / location and save — *no validation and a long bio breaks the layout: MD-46, MD-54*
- [x] Try a username that already exists — must say "Username already taken", not a generic failure — *a case variant gets through: MD-46*
- [x] Reopen the edit modal; fields are repopulated from the saved profile *(the modal owns its own field state now, not the page)*

**Create a match** — four step components, submit behind `matchService.createWithTeams`
- [x] Walk all four steps; progress dots and "Step N of 4" track correctly
- [x] Continue with no sport selected shows an error
- [x] Continue with empty title/location shows field errors
- [x] Step 3 rejects `31/02/2027`, a past date, and a date more than a year ahead
- [x] Step 4 rejects min rating greater than max rating — *Max Players isn't tied to team size: MD-49*
- [x] After creating, check Supabase for **all three**: the `matches` row, **both** `match_teams` rows, and your `match_participants` row. A partial result is MD-19/MD-20 territory.
- [x] The "⚡ Fill: 1 min test" button and the 1-minute duration appear in `npm run dev` and are **absent** from a production build (MD-09) — *present in dev; absent from every shipped `.next/static` chunk (the string only survives in a server source map)*

**Join / leave with squad spots** — `participantService`, occupancy maths in `features/matches/lib/occupancy.ts`
- [ ] Second account joins; counter and team slots update — **FAIL** *for the other open tab, which never updates: MD-36. The joiner's own view is correct.*
- [x] Join while reserving extra spots on your own team; the count includes them
- [x] Use "+ Squad" to reserve spots on the **opponent** team as well
- [x] Reopen "+ Squad" — the steppers start from what you already hold, not from 1 *(the panel re-reads props each time it opens)*
- [x] Fill one team completely; the other account can no longer pick that side — *unless their page is stale, which over-books: MD-43*
- [x] Leave the match — **all** reserved spots release and `current_players` returns to the correct number (MD-01) — *page sometimes stays stale: MD-39*
- [x] A full upcoming match vanishes from Home for non-participants but stays visible to players in it (MD-03)

**Private matches**
- [x] Open one as a non-participant → "Enter Invite Code"
- [x] A wrong code is rejected; the correct one unlocks the join panel — *but the code is in the API response: MD-42*
- [x] Share to a friend, then join from the notification — the link carries `?code=` — *Share on desktop drops the code: MD-51*

**Friends** — `PlayerSearch` / `usePlayerSearch` / `useFriendActions` are now shared by two pages
- [x] Search on `/friends` → Find People **and** on `/friends/invite`; both must behave identically
- [ ] Send a request; the other account's Navbar badge updates live — **FAIL**: MD-36, MD-37
- [x] Accept, then remove the friend — *the other side needs a reload (MD-36), and a just-sent request is missing from Sent (MD-52)*
- [x] Buttons show the right state per person: Add / Pending / Accept / Friends
- [x] Search a term containing `,` `(` `)` or an apostrophe — known bug MD-05, expect no results — *confirmed; `%` and `_` act as wildcards too: MD-48*

**Notifications** — row extracted, routing is now a per-type table
- [x] Each type navigates correctly: friend request → `/friends`; match invite → the match; match completed → the match; "did it happen" → the match
- [x] A `result_disputed` notification does nothing on click — known bug MD-06
- [x] Mark read, mark unread, dismiss, Mark all read, Clear read, Clear all — *hover-only on touch (MD-54), no confirmation on Clear all (MD-56)*

**Past match: result and rating** — `MatchResultSection` and `features/rate/`
- [x] Creator sees "Did this match happen?" and can answer either way — *afterwards the cancelled match is still rateable: MD-40*
- [x] Submit a result; the other account sees it and can Accept or Dispute — *negative and decimal scores accepted: MD-45*
- [x] Dispute with a counter score; the first account can Accept or Reject
- [x] Rate players; scores save, and **reloading the page restores them** *(resume path moved to `ratingService.listSubmittedScores`)* — *skips are lost: MD-55*
- [x] "Done" only enables once every assigned player is rated or skipped
- [x] Revisiting after Done shows "Ratings submitted"
- [x] Check `player_ratings` actually moved for a rated player — *but not when an existing review is updated: MD-44*

**Confirm dialogs** (MD-23) — all three must show the styled modal, never a browser popup
- [x] Leave match
- [x] Cancel match, as creator — *no loading state, failed once with a 500: MD-41*
- [x] "No, it didn't" on the match-happened prompt

**Feeds**
- [x] Home and Discover show the same matches for the same filters *(they share `MatchGrid` and `filterVisibleMatches` now)*
- [x] Sport filter chips work on both
- [x] The History toggle switches to past matches — *a fast double-toggle shows past matches in the upcoming feed: MD-39*
- [x] Discover's text search matches title, location and venue name
- [ ] A full match's card reads "Full" in red, not "0 spots" in orange (MD-31) — *text is right, colour is amber: MD-59. Cards also ignore status: MD-50*

**Venue account**
- [x] Log in as a `venue` account; `/venues/dashboard` loads
- [x] A `player` account is blocked from it
- [x] Confirm/decline a booking — needs a `bookings` row from the seeder, since the table has no UI (MD-13) — *failed in the first pass, fixed in MD-38*

#### D · Deliberately left broken

Not regressions from the restructure. These are tracked and were intentionally not fixed inside refactor commits, to keep those commits reviewable: **MD-05** (search filter), **MD-06** (disputed notification click), **MD-07** (registration error handling), **MD-08** (reset link while logged in), **MD-11** (cancelled matches in Recent Matches), **MD-19** (swallowed errors), **MD-20** (non-atomic spot updates), **MD-24** (result channel always subscribes).


### ~~MD-01 · Leaving a match doesn't release opponent-side reserved spots~~ — ✅ Fixed
**File:** `web/app/(app)/matches/[id]/page.tsx` (`handleLeave`)
The leave flow calls `adjust_match_player_count` with `-extra_spots` only. If the player also reserved spots on the opponent team (`extra_spots_opponent`), those stay counted in `current_players` forever, so the match shows phantom players and can wrongly stay/become `full`. CLAUDE.md documents the correct behavior: release `-(extra_spots + extra_spots_opponent)`.
**Fix:** `handleLeave` now sums `extra_spots + extra_spots_opponent` and passes the negative total to the RPC.

### ~~MD-02 · Join capacity check ignores held ("reserved") spots — teams can be overbooked~~ — ✅ Fixed
**File:** `web/app/(app)/matches/[id]/page.tsx` (`handleJoin`, join panel)
`handleJoin` counted team occupancy as the number of participant *rows* (`currentOnTeam`), and the join panel's `homeCount`/`awayCount`/`homeOpen`/`awayOpen` did the same. Neither included `extra_spots` or opponent-side `extra_spots_opponent` holds, so a team of 5 with 2 players + 3 held spots still showed 3 open slots and accepted new joins, overbooking the team.
**Fix:** extracted the squad panel's occupancy math into a shared `getTeamOccupancy(teamId, otherTeamId)` helper (own team's `1 + extra_spots` per row, plus `extra_spots_opponent` held by the other team's rows) and used it for `homeCount`/`awayCount` (join panel display) and the `handleJoin` capacity check.

### ~~MD-03 · Full matches disappear from the home feed~~ — ✅ Fixed
**Files:** `web/stores/matchStore.ts` (`fetchMatches`), `web/app/(app)/page.tsx`, `web/app/(app)/discover/page.tsx`
The upcoming query filtered `.eq('status', 'open')`, so the moment a match flipped to `full` it vanished from the feed entirely — even for players still in it.
**Fix:** the store now fetches `status IN ('open','full')` for upcoming matches. Chosen behavior (deliberate, not CLAUDE.md's "always show Full with a badge"): a full upcoming match is only shown to players who are already participants in it — everyone else it stays hidden from, since they can't join it anyway. Applied consistently on both Home and Discover (they share `matchStore`, so Discover needed the same participant-aware filter to avoid newly surfacing other people's full matches).

### ~~MD-04 · Private matches: the invite-code join flow doesn't exist~~ — ✅ Fixed
**Files:** `web/app/(app)/matches/[id]/page.tsx`, `web/stores/friendStore.ts` (`sendMatchInvites`), `web/app/(app)/notifications/page.tsx`
An `invite_code` is generated at creation and shown in the share text, but there is no way to *use* it: non-participants viewing a private match just see a disabled "Invite Only" button, and there's no code-entry UI anywhere. Worse, `sendMatchInvites` to friends doesn't include the code in the notification `data`, so even an explicitly invited friend cannot join a private match.
**Fix:** (a) the "Invite Only" disabled button is now "Enter Invite Code", which opens a small panel with a text input; entering the correct code sets a `codeVerified` flag that unlocks the normal join panel/flow. (b) `sendMatchInvites` now includes `invite_code` in the `match_invite` notification's `data`; the notifications page routes to `/matches/{id}?code={invite_code}` when present, and the match page auto-verifies against that query param on load.

### MD-05 · Free-text search breaks the PostgREST `.or()` filter
**Files:** `web/app/(app)/friends/page.tsx`, `web/app/(app)/friends/invite/page.tsx`
The search term is interpolated raw into `.or(\`username.ilike.%${search}%,full_name.ilike.%${search}%\`)`. A search containing `,`, `(`, `)`, or `.` corrupts the filter expression and the query errors (silently — results just go empty).
**Fix:** strip/escape PostgREST-reserved characters from the term before interpolating (or use two `.ilike` queries merged client-side).

### MD-06 · `result_disputed` notifications are dead on click
**File:** `web/app/(app)/notifications/page.tsx`
The match page inserts `result_disputed` notifications, but the notifications page has no branch for that type: no icon, and clicking does nothing (it should navigate to the match so the user can respond to the dispute).
**Fix:** handle `result_disputed` like `match_completed` (navigate to `/matches/{match_id}`, warning icon).

### MD-07 · Registration swallows failures (duplicate username, email confirmation)
**File:** `web/app/auth/register/page.tsx`
1. The `profiles` upsert result is never checked — a duplicate username (unique constraint) fails silently, and `authStore.fetchProfile` later invents a `user_xxxxxx` fallback username. There's also no pre-check that the username is free.
2. If Supabase email confirmation is enabled, `signUp` returns a user but no session; the page still toasts "Account created!" and pushes to `/`, where the proxy bounces the user to login with zero explanation.
**Fix:** check username availability before `signUp` (or surface the 23505), and branch on `authData.session === null` to show a "check your email to confirm" screen.

### MD-08 · Password-reset link breaks for already-logged-in users
**File:** `web/proxy.ts`
A logged-in user who clicks a reset-password email link hits `/auth/callback`, which the proxy redirects to `/` (rule: authed users are pushed off all `/auth` routes except `/auth/reset-password`) — before the PKCE code exchange runs. The reset flow dies.
**Fix:** also exempt `/auth/callback` from the authed-user redirect.

### ~~MD-09 · Test/dev artifacts shipped in the create wizard~~ — ✅ Fixed
**Files:** `web/features/create/lib/constants.ts`, `web/features/create/components/StepSchedule.tsx`
The "⚡ Fill: 1 min test" button and the `1`-minute entry in `DURATIONS` were development helpers visible to every user.
**Fix:** both are gated behind `IS_DEV` (`process.env.NODE_ENV === 'development'`) rather than deleted — they are what makes the post-match rating and result flows testable at all. `DURATIONS` omits the 1-minute option in production builds.

### ~~MD-10 · `SPORTS[match.sport]` crashes on unknown sport values + duplicated color map~~ — ✅ Fixed
**File:** `web/features/matches/components/MatchCard.tsx`
`sport.emoji` threw if the DB ever held a sport value not in `SPORTS`, taking down the whole grid. Separately, `getSportColor` re-hardcoded every sport color inline, duplicating `SPORTS[x].color`.
**Fix:** `SPORTS[match.sport] ?? SPORTS[SportType.Other]`, and `getSportColor` deleted in favour of `sport.color`. The card also now uses the shared `getMatchOccupancy` helper instead of its own copy of the occupancy reduce.

### MD-11 · Cancelled matches show up in "Recent Matches"
**File:** `web/hooks/useProfile.ts`
`playedCounts` correctly skips cancelled matches, but `matchHistory` (rendered as "Recent Matches" on profile pages) includes them — including matches auto-cancelled by `auto_cleanup_unconfirmed_matches`.
**Fix:** filter `status !== 'cancelled'` from history (or show a "Cancelled" badge deliberately).

### ~~MD-12 · Docs/code mismatch: default rating is 2.0 in SQL, 5.0 in CLAUDE.md~~ — ✅ Fixed
**Files:** `CLAUDE.md`, `supabase/migrations/0000_baseline_schema.sql`, `shared/services/ratingService.ts`
CLAUDE.md said player ratings default to 5.0/10; every SQL seed and the join-gate fallback used 2.0.
**Fix:** 2.0 is correct and the docs were wrong. CLAUDE.md now says so explicitly, the baseline migration records it with a note, and the fallback is a single named constant, `DEFAULT_RATING` in `ratingService`, instead of a `2.0` literal in the match page.

### ~~MD-31 · Match detail page & cards trust stale `status`/`current_players` instead of actual occupancy~~ — ✅ Fixed
**Files:** `web/app/(app)/matches/[id]/page.tsx`, `web/components/match/MatchCard.tsx`
The match detail page rendered `match.status` and `match.current_players` directly. Both can lag behind reality: squad-spot reservations (`extra_spots`/`extra_spots_opponent`) go through the `adjust_match_player_count` RPC, which doesn't reliably flip `matches.status` to `full` (the same drift MD-20 describes). A team actually full at 10/10 could still show an "OPEN" badge and "9/10 players". `MatchCard` had the same root problem — its "Full" badge used `match.status === 'full'` even though the adjacent "X spots left" text was already computed from actual occupancy, so a fully-held team showed "0 spots" in orange (warning) instead of "Full" in red (error).
**Fix:** compute actual occupancy from `match_participants` (`1 + extra_spots + extra_spots_opponent` per row) everywhere fullness is displayed. On the detail page, `isFull` and the player count now use this, and the status badge shows "FULL" (derived from actual occupancy) even when the DB `status` column is still `open`. In `MatchCard`, `isFull` is now derived the same way instead of trusting `match.status`.

### ~~MD-29 · Page navigation felt frozen, prompting manual reloads~~ — ✅ Fixed
**Files:** `web/components/layout/Navbar.tsx`, `web/hooks/useRealtime.ts`, `web/app/(app)/loading.tsx` (new), `web/components/ui/PageLoading.tsx` (new)
Two compounding issues made in-app navigation feel broken: (1) every page under `app/(app)/` is a client component with no `loading.tsx`/pending-nav indicator anywhere, so clicks gave zero visual feedback while `proxy.ts`'s `getUser()` network round-trip and the route's RSC payload resolved — looked frozen, prompting reloads; (2) Navbar passed a new inline callback to `useNotificationRealtime` on every render, and Navbar re-renders on every route change (`usePathname`), so the notifications Realtime channel was torn down and resubscribed on every single navigation.
**Fix:** added a shared `<PageLoading />` spinner and a `loading.tsx` on the `(app)` route group (covers all nested routes since none define a more specific one); memoized the Navbar's realtime callback with `useCallback` so the channel subscribes once.

> **MD-36 – MD-53** were found by the 2026-12-05 browser QA pass (five Playwright agents against the seeded fixtures, see MD-32). Each cause is what the tester traced. Where the ticket says *suspected*, confirm it before fixing.

### ~~MD-36 · Realtime is rejected for `matches`, `match_participants` and `notifications`~~ — ✅ Fixed
**Files:** `supabase/` (no publication setup anywhere), `shared/services/realtimeService.ts`
When the channel joins, the Realtime server replies `Unable to subscribe to changes with given parameters. Please check Realtime is enabled…` for `notifications` and for the `matches` part of the `match:<id>` channel. That error takes down the whole match channel. `match_results` subscribes fine. Effects:
- a join, leave or squad change never reaches other open tabs;
- friend requests and match invites never arrive live;
- the Navbar badge only changes on reload.

`grep -rn supabase_realtime supabase/` returns nothing, so the publication was configured by hand in the dashboard, and only for `match_results`.
**Done:** `supabase/migrations/0002_realtime_publication.sql` was applied on 2026-12-08. A subscription probe now gets "Subscribed to PostgreSQL" for all four tables, where three were rejected before. Still to re-test by hand: the live checks in MD-32 §C (a join seen from another tab, the friend-request badge).
**Fix:** add `matches`, `match_participants` and `notifications` to the `supabase_realtime` publication in a numbered migration (`ALTER PUBLICATION supabase_realtime ADD TABLE …`) so it is reproducible. Then re-test the live checks in MD-32. Several bugs below (MD-39, MD-43) are made worse by this one.

### ~~MD-37 · The Friends badge never updates live, even with realtime working~~ — ✅ Fixed
**File:** `web/components/layout/Navbar.tsx` (`handleNewNotification`)
The Navbar's realtime handler only refetches notifications. An incoming `friend_request` notification doesn't refresh `friendStore`, so `pendingInCount` only changes on mount or reload. MD-36 currently hides this.
**Fix:** when the new notification's type is `friend_request` or `friend_accepted`, also call the friend store's fetch.
**Done:** `subscribeToNotifications` now passes the inserted row, and the Navbar refetches friends for those two types. Declines and cancels send no notification, so the other side still needs a reload for those.

### ~~MD-38 · Venue booking Confirm/Decline shows success and changes nothing~~ — ✅ Fixed
**Files:** `shared/services/venueService.ts:26`, `supabase/migrations/0000_baseline_schema.sql:370`
`bookings` only has a SELECT RLS policy, so the venue owner's UPDATE matches 0 rows and returns no error. The service doesn't check the affected row count, so the toast says "Booking confirmed" and the row stays `pending` after reload.
**Fix:** add an UPDATE policy letting the owner of the booking's venue change `status`, and make the service request the updated row (`.select()`) so that zero rows comes back as an error.
**Done:** `supabase/migrations/0003_bookings_update_policy.sql` was applied on 2026-12-30. It lets owners update the `status` column only, and the service now reports zero updated rows as a failure. Checked in a browser as `test_venue`: a Confirm and a Decline both survive a reload. Checked through the API: the booker, an unrelated player and another venue's owner cannot change a booking, and the owner cannot edit its notes.

### MD-39 · Out-of-order responses: the feed and the match page show stale data
**Files:** `shared/stores/matchStore.ts` (`fetchMatches`), `web/features/matches/hooks/useMatchDetail.ts` (`loadMatch`)
Neither guards against an older request resolving after a newer one:
- **Feed:** on `/`, click History twice within about 0.2s. The feed shows "139 matches available", past matches included, until refresh (4 out of 4 attempts).
- **Match page:** after Leave, the page kept showing "Leave Match" and the old count in 2 of 5 attempts. `loadMatch` runs both from the action and from realtime events.
**Fix:** keep a request counter (or an `AbortController`) per fetch and drop any response that isn't the latest.

### MD-40 · Cancelled, didn't-happen and in-progress matches stay actionable
**Files:** `web/app/(app)/matches/[id]/page.tsx`, `web/features/matches/components/MatchActionBar.tsx`, `web/app/(app)/matches/[id]/rate/page.tsx`
Repro and effects:
- On a cancelled match (S06, or S16 after "It didn't happen"), "Report Result" and "Rate Players" still show, and `/rate` accepts ratings. The didn't-happen dialog itself promises "No ratings or result will be recorded."
- `MatchResultSection` renders whenever `isPast && isParticipant`.
- `canRate` never checks status, and the rate page checks neither status nor participation.
- Non-creators on a cancelled match keep "+ Squad" and "Leave Match", and "+ Squad" still writes. Only the creator branch checks for cancelled.
- An `in_progress` match (S04) still offers "+ Squad" and "Leave".
- Before the creator answers "Did this match happen?", participants can already report a result and rate players.
- Participants get no notification when a match is cancelled.

**Fix:** derive one `matchPhase` (upcoming / live / awaiting confirmation / completed / cancelled) and gate every action on it. Add a server-side check for ratings and results (an RLS `WITH CHECK` or a trigger on match status), and send a `match_cancelled` notification. A new notification type means a new enum value plus a CHECK constraint update.

### MD-41 · Cancel Match can fail silently, and confirm dialogs have no loading state
**Files:** `web/features/matches/hooks/useMatchDetail.ts` (`cancelMatch`), `web/components/ui/ConfirmDialog.tsx`, `supabase/match_completion_notifications.sql` (`unschedule_on_cancel`)
The first cancel attempt hung for about 18s and then the PATCH returned **500**. The match stayed open and no error toast appeared. Later attempts took 1–10s. The *suspected* cause is `cron.unschedule` inside the `unschedule_on_cancel` trigger under load or the statement timeout. Meanwhile:
- the dialog's confirm button stays enabled, so it can be clicked twice;
- Escape doesn't close any `ConfirmDialog`;
- after a successful cancel the page doesn't redirect;
- after "It didn't happen", the page still shows OPEN and the prompt stays clickable while the redirect is pending.

**Fix:** give `ConfirmDialog` a `loading` prop (disable the button, show a spinner) and Escape handling, and surface the error (this overlaps MD-19). Investigate the 500 with the Postgres logs.

### MD-42 · The private-match invite code is sent to every viewer
**Files:** `shared/services/matchService.ts` (`getById` selects `*`), `web/features/matches/hooks/useMatchDetail.ts` (`verifyCode`)
A non-invited player's match response includes `invite_code`, and the code check runs in the browser. Anyone can read the code in devtools and join.
**Fix:** stop selecting `invite_code` for non-creators (a column-limited view, or a select list chosen by role), and verify the code in a `SECURITY DEFINER` RPC that performs the join.

### MD-43 · Team capacity and rating gates are only enforced in the browser
**Files:** `web/features/matches/hooks/useMatchDetail.ts` (`join`), `shared/services/participantService.ts`
- **Over-booking:** On a padel 2v2, player C opens the join panel with Away at 0/2. Meanwhile player B fills Away. C's page doesn't update (MD-36) and C's join succeeds, so Away shows **3/2**. The check uses the participant list already loaded in the browser, and nothing in the DB enforces `team_size` or `max_players`.
- **Rating gate:** `min_rating`/`max_rating` are only checked client-side, so a direct API insert bypasses them.
- **Default rating:** a player with no rating row in a sport gets `DEFAULT_RATING` 2.0, so they pass any `max_rating` gate. That's why S23 lets the hero in.

**Fix:** move join into an RPC that locks the match row and checks capacity and rating in one transaction. This is the same RPC that MD-20 asks for. Decide separately whether an unrated player should count as 2.0 against a `max_rating`.

### MD-44 · Editing an existing review never moves the player's rating
**Files:** `shared/services/ratingService.ts` (`submitScore`), `supabase/rating_weight_by_reviews.sql:64`
`submitScore` upserts, and `update_player_rating` early-returns on UPDATE. On V01, a new score of 10 moved test_mate_b from 3.2 to 3.7. Changing test_mate_a's review from 6 to 10 with "Update" saved the score but left their rating at 3.7.
**Fix:** either recompute on UPDATE (subtract the old contribution, add the new one) or make reviews immutable and remove "Update". Note: CLAUDE.md's seeding rules rely on the trigger early-returning on UPDATE, so check `scripts/seed/` before changing the trigger.

### MD-45 · Score inputs accept negative and decimal values
**File:** `web/features/matches/components/MatchResultSection.tsx` (`handleSubmit`, `handleDispute`)
A dispute of Home `-1`, Away `2.5` was submitted and stored as `-1 – 2`, because `parseInt` truncates and `min="0"` isn't enforced. The other side was then offered "Away team wins" to accept.
**Fix:** validate non-negative integers (Zod), and add `CHECK (home_score >= 0 AND away_score >= 0)` plus the same for the counter columns.

### MD-46 · Usernames: case-variant duplicates and no validation in Edit Profile
**Files:** `web/features/profile/components/EditProfileModal.tsx`, `profiles.username` unique constraint
- `TEST_PLAYER` saves even though `test_player` exists, which makes impersonation possible.
- Edit Profile has no Zod schema, so `ab` and `bad name!!` both save. Registration requires at least 3 characters, but neither form restricts the character set.

**Fix:** a shared Zod username schema (3–20 chars, `[a-z0-9_]`, stored lower-case) used by register and edit, plus a unique index on `lower(username)`. Check for existing case-collisions before adding the index.

### MD-47 · A re-uploaded avatar keeps showing the old image for up to an hour
**Files:** `web/features/profile/hooks/useProfileActions.ts`, `shared/services/storageService.ts`
The path is always `{uid}/avatar.{ext}` (upsert) and the public URL has no version, so the CDN keeps serving the cached file (`cf-cache-status: HIT, max-age=3600`). Upload red, then green: everyone still sees red.
**Fix:** append `?v=<timestamp>` to the stored `avatar_url`, or upload to a unique filename and delete the old one.

### MD-48 · Player search treats `%` and `_` as wildcards and has no ordering
**File:** `shared/services/profileService.ts` (`search`)
Searching `%` returns 20 arbitrary profiles, including real (non-seed) users, which lets anyone list accounts. `test_` matches `testStadium` too. There is no ORDER BY, so with the 20-row limit an exact match can be pushed out.
**Fix:** escape `%`, `_` and `\` along with the MD-05 characters (one fix for both), require at least 2 characters, and order exact or prefix matches first.

### MD-49 · Max Players isn't tied to team size
**Files:** `web/features/create/components/StepSport.tsx`, `web/features/create/hooks/useCreateMatchForm.ts`
Basketball 5v5 with Max Players 4: after B holds 3 spots the match reads FULL and drops out of the feed, while the Teams card still shows 6 open slots. In the other direction, Max Players has no upper bound, so a 5v5 with max 12 can never be full.
**Fix:** derive `max_players = 2 × team_size` (or clamp it to that), and make the stepper reflect it.

### MD-50 · Match cards ignore the match status
**Files:** `web/features/matches/components/MatchCard.tsx`, `features/profile` Recent Matches
In History and Recent Matches, completed matches (S05, S12) read "Open · N spots left", in-progress S04 reads "Open", and cancelled S06 reads "Full".
**Fix:** check `status` (and `isMatchPast`) before the occupancy text, and show Completed, Cancelled or Live instead.

### MD-51 · The creator can't see or share a private match's code on desktop
**File:** `web/features/matches/hooks/useMatchDetail.ts` (`share`)
The code is shown nowhere on the match page. Without `navigator.share` (desktop Chromium), Share copies the plain URL with no `?code=`, so the recipient hits the code gate with no code. "Send to friends" is the only route that works.
**Fix:** show the code to the creator, and include `?code=` in the copied link.

### MD-52 · A friend request you just sent doesn't appear under Requests → Sent
**Files:** `shared/stores/friendStore.ts` (`sendRequest`), `web/features/friends/components/PendingRequests.tsx`
`sendRequest` stores the inserted row without the joined profile, and `PendingRequests` skips rows that have no profile, so the new request only appears after a reload.
**Fix:** return the row with the profile embedded (`.select('*, addressee:profiles(...)')`), or refetch after the insert.

### MD-53 · Profile loading can spin forever, and a slow login gives no feedback
**Files:** `web/hooks/useProfile.ts` (`fetchProfile`), `web/app/auth/login/page.tsx`
`fetchProfile` has no `try/finally`, so a single failed or hung request leaves the page stuck in loading. `/players/<id>` stayed stuck for over 22s, with "?" as the navbar avatar. Login sat on its spinner for 40s+ during a Supabase 504. Once it showed a raw "Failed to fetch" toast instead.
**Fix:** `try/finally` around the profile fetch, plus an error state with a retry. Put a timeout and a human-readable message on login. Both overlap MD-19.

> **MD-61 – MD-63 are 🔍 suspected:** the remaining MD-32 checklist items that nobody could exercise in the QA pass. Each is *likely* broken, based on the code and the known tickets, but unconfirmed. Run the repro first: either it confirms the bug and becomes a normal ticket, or the ticket gets closed.

### MD-61 · 🔍 Suspected · Registration with a real email address
**Files:** `web/app/auth/register/page.tsx`, `shared/services/authService.ts`, `shared/services/profileService.ts`
Never run since the restructure. Agents couldn't test it, because Supabase rejects `@seed.matchd.test` and then rate-limits sign-ups (MD-60). Expected to show:
- MD-07: the profile upsert failure is swallowed, and an email-confirmation sign-up is told "Account created!" and then bounced to login;
- MD-46: no username format validation.

**Repro:** register a `player` and a `venue` with real addresses (a `+alias` of your own works). Check:
- the `profiles` row and its `account_type`;
- what the user sees when email confirmation is on;
- a duplicate username;
- a duplicate email.

### MD-62 · 🔍 Suspected · Password reset, end to end
**Files:** `web/app/auth/forgot-password/page.tsx`, `web/app/auth/callback/route.ts`, `web/app/auth/reset-password/page.tsx`, `web/proxy.ts`
The QA pass only checked the forgot-password page's UI and validation. It never sent an email. Not run since the restructure moved `supabase.auth` into `authService`. MD-08 (a reset link clicked while logged in) is expected to fail.
**Repro:** as `test_reset` (the one seeded account with a real inbox), or your own account: request a reset, then click the link while logged out. The new password should save, and you should be signed out and land on login. Then repeat while logged in to confirm MD-08 is no worse.

### MD-63 · 🔍 Suspected · The live schema doesn't match `0000_baseline_schema.sql`
**Files:** `supabase/migrations/0000_baseline_schema.sql`, `supabase/migrations/0001_constrain_enum_columns.sql`
MD-32 §B is still open:
- `SELECT DISTINCT reason FROM user_reports` was never run;
- `0001` (the CHECK constraints) is not confirmed applied;
- the `[RECONSTRUCTED]` sections were never diffed against the live project.

The QA pass found two real gaps that point at reconstruction drift:
- `bookings` had no UPDATE policy (MD-38, since fixed);
- no file sets up the Realtime publication (MD-36).

**Repro:** run the §B queries, then `supabase db dump --schema public -f live_schema.sql` and diff it against the baseline. Fix whichever side is wrong and remove the markers.

---

## P2 — Missing features

### MD-13 · Venue accounts have no real product surface
Venue owners can register, but: there is no UI to create/edit a `venues` row; the create-match wizard never sets `venue_id` (location is free text only); there is no player-side booking flow, so the venue dashboard's bookings list can never be populated from the app.
**Scope:** venue onboarding form (name, address, sports, amenities, logo/cover upload), venue picker in the create wizard, and a minimal "request booking" action that inserts a `bookings` row.

### MD-14 · Squads exist as a page but can't be created or used
`app/(app)/squads/[id]/page.tsx` and the `Squad`/`SquadMember` types exist, but nothing links to a squad and there is no create/manage UI. Either build squad creation + member management (and tie it into squad-spot reservations, which currently just hold anonymous slots), or delete the page until the feature is scheduled.

### MD-15 · Level/rank system (Levels card placeholder)
CLAUDE.md notes the level value is a `—` placeholder. The profile now shows raw ratings; implement the planned level/rank derivation (e.g. tiers from `player_ratings.rating`) and display it on profile + public player pages.

### MD-16 · Match editing for creators
A creator's only lever is Cancel. Allow editing time, location, description, and rating range before the match starts (with a notification to participants on change).

### MD-17 · Price per player in the create wizard
`matches.price_per_player`/`currency` exist and are rendered on cards and the detail page, but the wizard never asks — every match is Free. Add an optional price field (display only; no payment processing per project rules).

### MD-18 · Pagination / limits on feeds
`fetchMatches` fetches every match in the table with nested participants; the history toggle fetches all past matches ever. Add `.limit()` + "load more" (or range pagination), and consider doing the fully-booked filtering server-side.

### MD-30 · Reserve opponent-side spots when joining, not just after
**File:** `web/app/(app)/matches/[id]/page.tsx` (join panel / `handleJoin`)
The "Choose your side" join panel only lets a joining player reserve extra spots on their own team (`squadSpots` → `extra_spots`). Reserving spots on the *opponent* team (`extra_spots_opponent`) is currently only possible after joining, via the creator-only squad panel. A player who wants to bring people for both sides (e.g. organizing a friendly where they're bringing both squads) has to join first, then separately open the squad panel to add opponent spots.
**Scope:** add an "Also reserve spots for the opposing team?" stepper to the join panel alongside the existing own-team spot counter, capped by `opponentOpenSlots`. Pass the value as `extra_spots_opponent` on the initial `match_participants` insert and include it in the `adjust_match_player_count` delta in `handleJoin` (currently only `extraSpots` is applied).

---

## P3 — Improvements & cleanup

### MD-19 · Swallowed Supabase errors throughout
Many mutations ignore `error` entirely: `handleLeave`, `handleCancelMatch`, `handleConfirmMatchHappened`, match-team inserts in the create flow (a failed `match_teams` insert leaves a broken match with no teams), `markAllAsRead` (updates local state even if the DB update failed), `fetchMatches`/`fetchMatchById` (errors render as "no matches"). Audit and surface failures with toasts; for creation, consider a single RPC that creates match + teams + creator participant atomically.

### MD-20 · Squad-spot adjustments are not atomic
Join/leave/update flows do participant INSERT/UPDATE/DELETE then a *separate* `adjust_match_player_count` RPC. If the second call fails (network, RLS), `current_players` drifts permanently. Move each flow into one RPC that does both in a transaction; also have the DB trigger release held spots on participant DELETE so clients can't forget.

### MD-21 · No lint/typecheck tooling
`package.json` has no `lint` script and no ESLint dependency (yet the code carries `eslint-disable` comments). Add ESLint (flat config) + `tsc --noEmit` script, and ideally a GitHub Actions workflow running both plus `next build` on push.

### ~~MD-22 · Duplicated UI blocks~~ — ✅ Fixed
- Ratings card → `features/profile/components/RatingsCard.tsx`, used by both the own-profile and public player pages (−42 lines on the latter). The repeated `5` unlock threshold is now `MATCHES_TO_UNLOCK_RATING`.
- Friend-search result row → `features/friends/components/PlayerSearchRow.tsx`, inside a `PlayerSearch` component that also owns the input, skeleton and empty state, so both pages share the whole block. The debounce and the five request actions became `usePlayerSearch` and `useFriendActions`.
- Home and Discover → shared `features/matches/components/MatchGrid.tsx`; Discover was kept (it has the search box) rather than dropped. The "hide full upcoming matches unless you're in them" filter, which was duplicated and re-implemented the occupancy maths a third time, is now `filterVisibleMatches`.

Further duplication removed while in there: `PersonRow` (the avatar/name/handle row, 4 copies on the friends page alone), `EmptyState`, `SkeletonRows`, `ScoreInput` (the Home–Away entry pair, verbatim twice in the match result flow), `RateSection`/`RatePlayerRow`, `RateClosedScreen`, and `ui/BackButton` (copy-pasted across five pages).

### ~~MD-23 · Native `confirm()` dialogs~~ — ✅ Fixed
**Files:** `web/components/ui/ConfirmDialog.tsx`, `web/features/matches/hooks/useMatchDetail.ts`
Leave, cancel-match and "it didn't happen" used browser `confirm()`.
**Fix:** `useMatchDetail` holds a pending-confirmation descriptor (title, message, label, action) that the page renders as a `ConfirmDialog`, so all three flows stay in one place and each gets a real explanation instead of "Continue?".

### MD-24 · `match_results` realtime channel subscribes on every match visit
`useMatchResult` opens INSERT/UPDATE subscriptions the moment any match detail page mounts, including future matches where no result can exist. Gate the subscription on `isPast && isParticipant`.

### MD-25 · `in_progress` status is never used
The lifecycle documents `open → full → in_progress → completed/cancelled`, but nothing ever sets `in_progress`. Either set it (e.g. the pg_cron completion job, or derive client-side between start and end) or drop it from the type and docs.

### MD-26 · Dead filter: `filters.city`
`matchStore` carries a `city` filter that no query uses and no UI sets. Wire it up (venue city / location match) or remove it.

### MD-27 · Zod v4 deprecations
`z.string().email()` is deprecated in Zod 4 (project uses `zod@^4.4.3`) — switch to `z.email()` in login/register schemas.

### MD-28 · Venue accounts appear in player search
"Find People" and invite search return `venue` profiles as if they were players (friend requests, match invites). Filter `account_type = 'player'` — or define what befriending a venue means.

### MD-33 · `/venues/[id]` crashes when `venues.sports` is NULL
**File:** `web/app/(app)/venues/[id]/page.tsx`
The Sports block is gated on `venue.sports.length > 0` with no null guard, so a venue row with `sports = NULL` throws on render. `venues.sports` is nullable (`sport_type[]`, no NOT NULL, no default) and nothing in the app ever writes a venue row, so any row created by hand or by a seeder can hit this. The Amenities block two lines below *is* guarded (`venue.amenities && venue.amenities.length`), which is what makes it look like an oversight rather than a decision.
**Fix:** guard it the same way as `amenities`. Reproducible with the `nullsports` fixture (`npm run seed -- --reset --include-breakers`).

### MD-34 · A `blocked` friendship is invisible, so "Add Friend" hits a raw 23505
**Files:** `shared/services/friendService.ts`, `shared/stores/friendStore.ts`
`listAll` only ever queries `status = 'accepted'` and `status = 'pending'`, so a row with `status = 'blocked'` never reaches the client. `getRelation` therefore reports `FriendRelationKind.None`, the profile offers "Add Friend", and the INSERT violates `UNIQUE(requester_id, addressee_id)` — surfacing the bare Postgres message in a toast. Nothing in the UI can create a `blocked` row today, but the status is in the enum and the CHECK constraint, so it is reachable.
**Fix:** either query `blocked` and add a `FriendRelationKind` for it (hiding the action), or map `23505` to a human message the way `reportService` does with `DUPLICATE_REPORT_CODE`. Reproducible with the `test_blocked` fixture.

### MD-35 · The schema has no explicit indexes at all
**File:** `supabase/migrations/0000_baseline_schema.sql`
`grep -rn "CREATE INDEX" supabase/` returns nothing — only the implicit PK and UNIQUE indexes exist. The hot paths all filter on unindexed columns:
- `match_participants.player_id` — `listMatchHistory` *and* `listConfirmedForCounting`, i.e. twice on every profile page view
- `notifications.user_id` — every page load, via the Navbar
- `matches.scheduled_at` — both feed queries
- `match_ratings.rater_id` — `update_player_rating` runs two aggregates over it per inserted review, so review inserts are O(n²)

At ~250 matches this is sluggish-but-usable; it will not stay that way. The rater one is the sharpest: seeding ~900 reviews means ~1,800 sequential scans over a growing table.
**Fix:** add the four indexes as a numbered migration. Worth measuring first with `EXPLAIN ANALYZE` on the live project so the ticket carries real numbers.

### MD-54 · Mobile layout breaks (390px) and touch-only gaps
- `/notifications` is 418px wide: the header row doesn't wrap, "Mark all read" wraps onto 3 lines and "Clear all" is cut off (`app/(app)/notifications/page.tsx`).
- `/matches/[id]/rate` is 422px wide: the Skip button overflows the card (`features/rate/components/RatePlayerRow.tsx`).
- A long unbroken bio (e.g. a pasted URL) makes `/profile` 15,765px wide. `ProfileHeaderCard.tsx` has no `break-words`, and bio, name and location have no length limits.
- "Mark as unread" and "Dismiss" on a notification are `opacity-0 group-hover:opacity-100`, so they can't be reached on touch screens (`NotificationRow.tsx`).
- "Leave Match" wraps onto two lines, and held-slot names truncate to "test_…".

### MD-55 · Rate page: Skip has no feedback and is lost on reload
**Files:** `features/rate/components/RatePlayerRow.tsx`, `features/rate/hooks/useRateMatch.ts`
After Skip the row looks unchanged. The only sign is "Done" appearing once everyone is rated or skipped. Skips are kept only in the page, so a reload brings back every skipped player and hides Done again. Clearing a score field also stores `NaN` (`parseFloat('')`), which logs React "Received NaN for the value attribute" errors.
**Fix:** a visible "Skipped · Undo" state, persisted skips (a nullable-score review row or a local draft), and treat an empty field as `null`.

### MD-56 · Destructive actions without confirmation, and a lying "copied" toast
- "Clear all" notifications deletes everything on one click with no undo. "Remove friend" does the same, and clicking "Pending" on a profile silently cancels the request. Use `ConfirmDialog`.
- `/friends/invite` toasts "Invite link copied!" even when `clipboard.writeText` rejects: it is neither awaited nor caught. On plain http over a LAN address `navigator.clipboard` is undefined and it throws a TypeError.

### MD-57 · Venue accounts get the player experience
Related to MD-13 and MD-28.
- **Player-only pages and actions:** the home page is the player feed with "New Match", `/create` is open to venues, and the venue profile shows "Friends / Invite Friends".
- **Hard to reach:** the dashboard is only in the avatar dropdown, a venue has no link to its own public page, and venue pages are only reachable through a match with a venue (Seaside Padel can't be reached at all).
- **Missing booking details:** bookings don't show their linked match or their notes.
- **Wrong message while loading:** the dashboard flashes "only accessible to venue accounts" to venue owners while the profile loads.

### MD-58 · `.single()` where zero rows is normal → 406 errors in the console
`ratingService.getForSport` (every join by a player unrated in that sport) and `venueService.getIdByOwner` (players, and venue accounts with no venue, called twice per dashboard load) use `.single()`. The fallbacks work, but every call logs an HTTP 406. Switch both to `.maybeSingle()`, and skip `getIdByOwner` for non-venue accounts.

### MD-59 · UI wording and polish (from the 2026-12-05 QA pass)
- "Full" badges are amber (`warning`), not red as MD-31 intended (`MatchCard.tsx`, `MatchHero.tsx`). The COMPLETED badge is red, the same as CANCELLED.
- The V02 page reads "Reviews close 7days after the match": the space is lost in the JSX (`rate/page.tsx:24`). The profile says "1 confirmed wins". Price renders "7.5 EUR" instead of "7.50" (`formatPrice`).
- Home says "0 matches available" while the cards are still loading.
- An abandoned result is titled "Result disputed", even for the user who rejected the counter. Result cards never say which side (Home or Away) you're on.
- The cancel confirm puts "Cancel" next to "Cancel match". Rename the dismiss button to "Keep match".
- The join button reads a disabled "Join ..." until a side is picked. The rating refusal only appears after clicking Join; show it up front.
- Held slots show the holder's username with a generic avatar, so a full team reads "test_mate_a" five times. `TeamSlots` uses DB order, not always Home first.
- Notifications: a re-sent friend request leaves duplicate rows, sharing the same match twice creates two identical invites, and friend-request rows stay after the request is handled. Only a dispute notifies the other team; submit, confirm and reject don't.
- The avatar fallback differs: an initial in the Navbar, a person icon on the profile.
- `test_newbie`'s profile shows only the header card, with no empty-state prompts (no "join your first match", etc.).

### MD-60 · Test-data tooling and docs drift
- **`npm run seed:sweep` fails** with `listUsers: Database error finding users` (GoTrue). It failed twice on 2026-12-05. Teardown worked only after the three QA-created matches were registered by hand. Until this is fixed, anything created through the UI by a seeded account is orphaned by `seed:down` (`creator_id` → NULL). Either fix the sweep, or have teardown also register matches whose `creator_id` is a registered user before deleting users. The second is more robust.
- **Registration can't be tested with fixtures:** Supabase rejects `@seed.matchd.test` addresses as invalid, then rate-limits sign-ups (429).
- **`scripts/FIXTURES.md` drift:**
  - S09 shows occupancy 7/4, not 9.
  - S13 derives 8, not 9.
  - S08's "Rooftop basketball" is mini football and S09's "Early birds 8v8" is padel 2v2.
  - S23 doesn't refuse the hero, who has no tennis rating (see MD-43).
  - S03, S08 and S09 can't be found by ID in `/discover`, because full matches are hidden from non-participants.
  - S22 only admits the hero while his 5v5 rating stays at 4 or above.
  - The hero's basketball count becomes 4/5 once S04 ends.
- **CLAUDE.md** describes a "Levels" card on `/profile` that no longer exists. Only the header, RatingsCard and RecentMatches render.
