---
name: matchd-test-data
description: Add, inspect or remove the MatchD seeded test fixtures (~150 player accounts, 8 venues, ~250 matches). Use whenever the user asks to seed, reseed, reset, check, clean up, or delete the test data / test accounts / fixtures / seeded matches — including phrasings like "delete the test data", "get rid of the fake accounts", "put the test data back" or "is the test data still in there?".
---

# MatchD test data

The fixtures live in the **same Supabase project the app normally uses**
(`lcbucyanumouzwskrthe`). There is no separate test project. The user's own
account and data sit alongside the fixtures and **must survive** any cleanup.

That single fact drives every rule below.

## The invariant

> Seeded rows are removed **by id**, read from the `seed_registry` table.
> Never by table, never by date, never by "everything that looks seeded".

`scripts/seed/db.mjs` deliberately has no `deleteAll()` for this reason. If you
find yourself writing `DELETE FROM matches` or `.delete().not('id','is',null)`
against this project, stop — that is the failure this design exists to prevent.

## Commands

All run from the repo root. They need `scripts/.env.seed.local` to hold a
valid `SUPABASE_SERVICE_ROLE_KEY` (git-ignored; the user pastes it once).

```bash
npm run seed:status        # read-only: what is seeded right now
npm run seed               # add the fixtures (refuses if already seeded)
npm run seed -- --reset    # remove the existing seed, then seed again
npm run seed:down          # remove the seeded data, keep everything else
npm run seed -- --dry-run  # gates + plan, writes nothing
npm run seed:sweep         # recovery only — see below
```

Add `--include-breakers` to `seed` to also create the fixtures that are
**expected to crash** known bugs (e.g. a venue with `sports = NULL`, which
`/venues/[id]` has no null guard for — MD-33).

## Answering "delete the test data"

1. `npm run seed:status` first, so you can tell the user what is about to go.
2. `npm run seed:down`.
3. Report what the summary printed. It is not done until you have confirmed:
   - the accounts, matches and venues removed,
   - `nightly cron jobs: 2` (or whatever it restored),
   - that the baseline check passed — teardown re-counts every table and
     **fails loudly** if any row that existed before seeding is gone.

Teardown is safe to re-run. If it dies partway, the registry is still intact
and the next run continues from where it stopped.

## What teardown handles that looks surprising

- **Your own matches that a seeded account joined.** Removing the seeded
  participant fires `update_match_player_count`'s DELETE branch, which forces
  `status = 'open'` unconditionally — which would clobber a real match that
  was `completed` or `cancelled`. Teardown snapshots those matches into
  `seed_registry` first and restores their status at the end.
- **Results a seeded account submitted on your match.**
  `match_results.submitted_by` is `NOT NULL` with no `ON DELETE` action, so
  such a row blocks deleting the account. Teardown deletes those result rows
  and says exactly which matches were affected. Unavoidable — mention it.
- **The two nightly pg_cron jobs** are paused for the life of the seed (they
  rewrite fixtures overnight: auto-resolve flips stale results to `confirmed`,
  firing Elo and overwriting the calibrated ratings). They are backed up into
  `seed_registry` and restored by teardown. If the summary says
  `NOT RESTORED`, re-apply `supabase/auto_resolve_results.sql` and
  `supabase/match_confirmation.sql`.
- **Per-match cron jobs** are unscheduled by explicit id list only. A pattern
  match on `notify-match-%` would also kill the jobs for the user's real
  matches.

## Recovering without a usable registry

Only if `seed_registry` was dropped, or a seed crashed before recording
itself. `npm run seed:sweep` re-identifies seeded accounts by email domain
(`@seed.matchd.test`, plus the one real-email account), re-registers their
venues and matches, then tears down.

Its one blind spot is the deliberate `creator_id = NULL` fixture match, which
has no owner to trace. Sweep **reports** ownerless matches and does not delete
them. Review that list with the user before touching anything; do not guess
from a title pattern, since it could match a match they created themselves.

## Setup, if the data has never been seeded here

1. Apply `supabase/seed_registry.sql` in the Supabase SQL editor. Additive —
   one table and three functions, nothing existing is modified. Gate 4 refuses
   to seed without it, because unrecorded fixtures could never be removed.
2. Put the service_role key in `scripts/.env.seed.local`.
3. `npm run seed -- --dry-run`, then `npm run seed`.

`pg_cron` must already be enabled (it is, in this project — the nightly jobs
exist). The schema itself is already applied; `supabase/schema_full.sql` is
for bootstrapping a *different*, empty project and is not needed here.

## Safety model

Four gates in `scripts/seed/config.mjs` run before any write:

1. URL shape and key length.
2. `SEED_CONFIRM_PROJECT_REF` must equal the ref in `SUPABASE_URL`.
3. **Allowlist** — `SEED_TARGET_REF` is a committed constant naming the one
   project that may be written to. No flag or env var overrides it. Changing
   it is a deliberate commit.
4. Live checks: the key really is service_role, the `avatars` bucket exists,
   `seed_registry` exists, and no seed is already present (unless `--reset`).
   Records a baseline row count for teardown to verify against.

## Reference

- `scripts/FIXTURES.md` — every account, and which fixture reaches which
  screen. Fixture IDs are in match titles (`[S08] …`), so any fixture can be
  found by typing its ID into `/discover`.
- `supabase/seed_registry.sql` — the cascade map, and why matches need their
  own delete root (`matches.creator_id` is `ON DELETE SET NULL`, so deleting
  the creator would orphan the match instead of removing it).
- The seeder is **not idempotent by design**: the rating triggers early-return
  on UPDATE, so a second pass over the same rows silently stops moving
  `peer_rating` and applies no Elo. Always `--reset` rather than re-seeding.
