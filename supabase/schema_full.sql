-- =====================================================================
--  schema_full.sql  —  GENERATED FILE, DO NOT EDIT BY HAND
-- =====================================================================
--
--  Regenerate with:  node scripts/gen-schema.mjs
--
--  WHAT THIS IS
--  A concatenation of the 13 SQL files in supabase/, in the order
--  documented in supabase/README.md. That order is NOT filename order --
--  applying the folder alphabetically would install OLDER versions of
--  update_player_rating and update_elo_rating over the current ones.
--  supabase/README.md remains the authoritative record of which file owns
--  which function; this file is derived from it.
--
--  FRESH PROJECTS ONLY -- THIS FILE IS NOT RE-RUNNABLE
--  0000_baseline_schema.sql's CREATE POLICY statements have no
--  IF NOT EXISTS, so a second run fails on the first duplicate policy.
--  Everything else is idempotent (CREATE OR REPLACE / IF NOT EXISTS /
--  DROP TRIGGER IF EXISTS before every CREATE TRIGGER).
--
--  BEFORE YOU PASTE THIS
--  Enable the pg_cron extension (Dashboard -> Database -> Extensions).
--  auto_resolve_results.sql and match_confirmation.sql call cron.schedule()
--  at top level with no exception handler, so without pg_cron those
--  sections fail outright.
--
--  AFTER YOU PASTE THIS (test projects: strongly recommended)
--  The two nightly jobs below rewrite data under you -- auto-resolve flips
--  submitted/disputed results to confirmed (which applies Elo and
--  overwrites ratings), and cleanup cancels stale open matches:
--
--      SELECT cron.unschedule('auto-resolve-stale-results');
--      SELECT cron.unschedule('cleanup-unconfirmed-matches');
--
--  APPLY ORDER
--    1. migrations/0000_baseline_schema.sql
--       Enums, 13 tables, RLS, storage, the participant-count trigger, adjust_match_player_count
--    2. migrations/0001_constrain_enum_columns.sql
--       CHECK constraints mirroring shared/enums onto the five TEXT columns
--    3. rating_migration.sql
--       match_results + RLS; elo_rating/peer_rating/elo_applied; first EMA rating logic
--    4. rating_precision.sql
--       Widens the three rating columns to NUMERIC(5,3)
--    5. rating_hardening.sql
--       Upward boost cap and rater-credibility weighting
--    6. elo_trigger_fix.sql
--       Creates the update_elo_rating TRIGGER (the body is replaced by the next file)
--    7. rating_weight_by_reviews.sql
--       AUTHORITATIVE update_player_rating and update_elo_rating bodies
--    8. review_deadline.sql
--       enforce_review_deadline — reviews close 7 days after kickoff
--    9. auto_resolve_results.sql
--       disputed_at, stamp_disputed_at, nightly auto_resolve_stale_results
--   10. match_completion_notifications.sql
--       notify_match_completion + per-match scheduling, unschedule_on_cancel
--   11. match_confirmation.sql
--       confirmation_sent_at, send_match_confirmation_check, handle_match_completion, nightly cleanup. Supersedes the scheduling trigger above
--   12. migrations/0002_realtime_publication.sql
--       Adds the four subscribed tables to the supabase_realtime publication (MD-36)
--   13. migrations/0003_bookings_update_policy.sql
--       Venue owners can update the status of bookings at their own venue (MD-38)
-- =====================================================================



-- #####################################################################
-- #   1/13  migrations/0000_baseline_schema.sql
-- #  Enums, 13 tables, RLS, storage, the participant-count trigger, adjust_match_player_count
-- #####################################################################

-- =============================================================================
-- 0000_baseline_schema.sql — MatchD base schema
-- =============================================================================
--
-- WHY THIS FILE EXISTS
--
-- Until now the database was not in version control. The 12 core tables lived
-- only in a prose document at the repo root ("claude initial instructions.md",
-- the sql block starting around line 42), and several columns, one whole table
-- and one RPC existed *only* in the hosted Supabase project, having been typed
-- straight into the SQL editor. There was no way to rebuild the database from
-- this repo, and no way to see what the database actually looks like without
-- opening the dashboard.
--
-- This file is the starting point: everything needed to create the schema from
-- nothing, as it is believed to exist today.
--
-- HOW ACCURATE IS IT
--
-- Sections marked [VERIFIED] come from SQL that is in this repo.
-- Sections marked [RECONSTRUCTED] were rebuilt from the TypeScript types, the
-- queries the app makes, and CLAUDE.md, because no SQL for them exists
-- anywhere. They are the best available reading, not a transcript.
--
-- Before trusting this file, diff it against the real thing:
--
--   supabase db dump --schema public -f live_schema.sql
--   # or: pg_dump --schema-only --schema=public "$DATABASE_URL" > live_schema.sql
--
-- and correct whatever differs. Until that diff has been done once, treat the
-- [RECONSTRUCTED] parts as unconfirmed.
--
-- ORDERING: run this first, then the files listed in supabase/README.md.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- ENUM TYPES  [VERIFIED]
--
-- These four are real Postgres enums. Their presence in the live database is
-- confirmed by later patch scripts declaring plpgsql variables of type
-- sport_type (elo_trigger_fix.sql, rating_migration.sql,
-- rating_weight_by_reviews.sql).
--
-- Every other constrained column is TEXT with a CHECK constraint instead —
-- see 0001_constrain_enum_columns.sql. Each one mirrors a TypeScript enum in
-- shared/enums/; the two must be changed together.
-- -----------------------------------------------------------------------------

DO $$ BEGIN
  CREATE TYPE sport_type AS ENUM (
    'football', 'mini_football_5v5', 'mini_football_8v8', 'padel',
    'tennis', 'basketball', 'volleyball', 'other'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE match_status AS ENUM ('open', 'full', 'in_progress', 'completed', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE account_type AS ENUM ('player', 'venue');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE team_side AS ENUM ('home', 'away');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- -----------------------------------------------------------------------------
-- PROFILES  [VERIFIED] — extends Supabase auth.users
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS profiles (
  id           UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  account_type account_type NOT NULL DEFAULT 'player',
  username     TEXT UNIQUE NOT NULL,
  full_name    TEXT,
  avatar_url   TEXT,
  bio          TEXT,
  location     TEXT,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);


-- -----------------------------------------------------------------------------
-- PLAYER RATINGS  [VERIFIED] — one row per (player, sport)
--
-- The visible `rating` blends `elo_rating` (match outcomes) and `peer_rating`
-- (reviews). All three start at 2.0 and are NUMERIC(5,3).
--
-- NOTE (MD-12): CLAUDE.md said the default was 5.0. The SQL has always used
-- 2.0 (rating_migration.sql sets the default and seeds both sub-ratings at
-- 2.0; rating_precision.sql widens the columns). 2.0 is correct — the docs
-- were wrong, and this matters because matches gate joining on `min_rating`.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS player_ratings (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id     UUID REFERENCES profiles(id) ON DELETE CASCADE,
  sport         sport_type NOT NULL,
  rating        NUMERIC(5,3) DEFAULT 2.0 CHECK (rating >= 1 AND rating <= 10),
  elo_rating    NUMERIC(5,3) NOT NULL DEFAULT 2.0,
  peer_rating   NUMERIC(5,3) NOT NULL DEFAULT 2.0,
  elo_applied   BOOLEAN NOT NULL DEFAULT FALSE,
  total_matches INT DEFAULT 0,
  wins          INT DEFAULT 0,
  rating_count  INT DEFAULT 0,
  UNIQUE (player_id, sport)
);


-- -----------------------------------------------------------------------------
-- VENUES  [VERIFIED] — owned by `venue` accounts
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS venues (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    UUID REFERENCES profiles(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  address     TEXT NOT NULL,
  city        TEXT NOT NULL,
  latitude    NUMERIC(9,6),
  longitude   NUMERIC(9,6),
  phone       TEXT,
  email       TEXT,
  logo_url    TEXT,
  cover_url   TEXT,
  sports      sport_type[],
  amenities   TEXT[],
  verified    BOOLEAN DEFAULT FALSE,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);


-- -----------------------------------------------------------------------------
-- MATCHES  [VERIFIED, except two columns]
--
-- `rating_notifications_sent` is [RECONSTRUCTED]: it is read by
-- match_completion_notifications.sql and by the match detail page, but no
-- script in this repo ever creates it.
-- `confirmation_sent_at` is [VERIFIED] (match_confirmation.sql adds it).
--
-- `current_players` counts held squad spots as well as participant rows, so it
-- can drift from the row count; see adjust_match_player_count below and
-- MD-20/MD-31. The app therefore computes fullness from the rows
-- (web/features/matches/lib/occupancy.ts) rather than trusting this column.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS matches (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id                UUID REFERENCES profiles(id) ON DELETE SET NULL,
  venue_id                  UUID REFERENCES venues(id) ON DELETE SET NULL,
  sport                     sport_type NOT NULL,
  title                     TEXT NOT NULL,
  description               TEXT,
  location_name             TEXT NOT NULL,
  latitude                  NUMERIC(9,6),
  longitude                 NUMERIC(9,6),
  scheduled_at              TIMESTAMPTZ NOT NULL,
  duration_minutes          INT DEFAULT 90,
  max_players               INT NOT NULL,
  current_players           INT DEFAULT 0,
  team_size                 INT NOT NULL,            -- players per team
  min_rating                NUMERIC(4,2) DEFAULT 1.0,
  max_rating                NUMERIC(4,2) DEFAULT 10.0,
  is_private                BOOLEAN DEFAULT FALSE,
  invite_code               TEXT UNIQUE,
  status                    match_status DEFAULT 'open',
  price_per_player          NUMERIC(8,2) DEFAULT 0,  -- no payment flow yet
  currency                  TEXT DEFAULT 'EUR',
  rating_notifications_sent BOOLEAN DEFAULT FALSE,   -- [RECONSTRUCTED]
  confirmation_sent_at      TIMESTAMPTZ,
  created_at                TIMESTAMPTZ DEFAULT NOW()
);


-- -----------------------------------------------------------------------------
-- MATCH TEAMS  [VERIFIED] — exactly one home and one away row per match
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS match_teams (
  id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID REFERENCES matches(id) ON DELETE CASCADE,
  side     team_side NOT NULL,
  name     TEXT,
  UNIQUE (match_id, side)
);


-- -----------------------------------------------------------------------------
-- MATCH PARTICIPANTS  [VERIFIED, except three columns]
--
-- extra_spots / extra_spots_opponent / rating_submitted are [RECONSTRUCTED]:
-- the app reads and writes all three but no script here creates them.
--
-- A player has at most one row per match. `extra_spots` holds places on their
-- own team for people they are bringing; `extra_spots_opponent` holds places
-- on the opposing team. Both are counted into matches.current_players via
-- adjust_match_player_count, not by the row trigger.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS match_participants (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id             UUID REFERENCES matches(id) ON DELETE CASCADE,
  player_id            UUID REFERENCES profiles(id) ON DELETE CASCADE,
  team_id              UUID REFERENCES match_teams(id) ON DELETE SET NULL,
  joined_at            TIMESTAMPTZ DEFAULT NOW(),
  status               TEXT DEFAULT 'confirmed',  -- see 0001 for the CHECK
  extra_spots          INT NOT NULL DEFAULT 0,    -- [RECONSTRUCTED]
  extra_spots_opponent INT NOT NULL DEFAULT 0,    -- [RECONSTRUCTED]
  rating_submitted     BOOLEAN NOT NULL DEFAULT FALSE, -- [RECONSTRUCTED]
  UNIQUE (match_id, player_id)
);


-- -----------------------------------------------------------------------------
-- SQUADS  [VERIFIED] — a named group of players.
-- No create/manage UI exists yet (MD-14).
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS squads (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  creator_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS squad_members (
  squad_id  UUID REFERENCES squads(id) ON DELETE CASCADE,
  player_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (squad_id, player_id)
);


-- -----------------------------------------------------------------------------
-- FRIENDSHIPS  [VERIFIED]
--
-- Directional on request (requester -> addressee), mutual once accepted.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS friendships (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  addressee_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  status       TEXT DEFAULT 'pending',  -- see 0001 for the CHECK
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (requester_id, addressee_id)
);


-- -----------------------------------------------------------------------------
-- MATCH RATINGS  [VERIFIED] — one score per (match, rater, rated player)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS match_ratings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id        UUID REFERENCES matches(id) ON DELETE CASCADE,
  rater_id        UUID REFERENCES profiles(id) ON DELETE CASCADE,
  rated_player_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  sport           sport_type NOT NULL,
  score           INT CHECK (score >= 1 AND score <= 10),
  comment         TEXT,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (match_id, rater_id, rated_player_id)
);


-- -----------------------------------------------------------------------------
-- NOTIFICATIONS  [VERIFIED]
--
-- Any authenticated user may INSERT, which is what lets one user notify
-- another (friend requests, match invites). Reads are limited to your own.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID REFERENCES profiles(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,  -- see 0001 for the CHECK
  title      TEXT NOT NULL,
  body       TEXT,
  data       JSONB,
  read       BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);


-- -----------------------------------------------------------------------------
-- BOOKINGS  [VERIFIED] — venue-side reservations.
-- No player-facing booking flow exists yet (MD-13).
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS bookings (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id   UUID REFERENCES venues(id) ON DELETE CASCADE,
  match_id   UUID REFERENCES matches(id) ON DELETE SET NULL,
  booked_by  UUID REFERENCES profiles(id) ON DELETE SET NULL,
  field_name TEXT,
  starts_at  TIMESTAMPTZ NOT NULL,
  ends_at    TIMESTAMPTZ NOT NULL,
  status     TEXT DEFAULT 'pending',  -- see 0001 for the CHECK
  notes      TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);


-- -----------------------------------------------------------------------------
-- USER REPORTS  [RECONSTRUCTED]
--
-- No SQL for this table exists anywhere in the repo; it was rebuilt from
-- shared/types/report.ts, the insert in shared/stores/friendStore.ts, and
-- CLAUDE.md. The unique constraint is what makes a duplicate report surface as
-- error 23505, which the app relies on to say "you already reported this user".
--
-- Deliberately has no SELECT policy: reports are write-only from the client.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS user_reports (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  reported_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL,  -- see 0001 for the CHECK
  details     TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (reporter_id, reported_id)
);


-- =============================================================================
-- ROW LEVEL SECURITY
-- =============================================================================

ALTER TABLE profiles           ENABLE ROW LEVEL SECURITY;
ALTER TABLE player_ratings     ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches            ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_teams        ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_ratings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE venues             ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings           ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications      ENABLE ROW LEVEL SECURITY;
ALTER TABLE friendships        ENABLE ROW LEVEL SECURITY;
ALTER TABLE squads             ENABLE ROW LEVEL SECURITY;
ALTER TABLE squad_members      ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_reports       ENABLE ROW LEVEL SECURITY;

-- Profiles / ratings / matches / participants  [VERIFIED]
CREATE POLICY "Public profiles are viewable by everyone" ON profiles FOR SELECT USING (true);
CREATE POLICY "Users can update own profile" ON profiles FOR UPDATE USING (auth.uid() = id);
CREATE POLICY "Users can insert own profile" ON profiles FOR INSERT WITH CHECK (auth.uid() = id);

CREATE POLICY "Player ratings viewable by everyone" ON player_ratings FOR SELECT USING (true);

CREATE POLICY "Matches viewable by everyone" ON matches FOR SELECT USING (true);
CREATE POLICY "Authenticated users can create matches" ON matches FOR INSERT WITH CHECK (auth.role() = 'authenticated');
CREATE POLICY "Creator can update their match" ON matches FOR UPDATE USING (auth.uid() = creator_id);

CREATE POLICY "Participants viewable by everyone" ON match_participants FOR SELECT USING (true);
CREATE POLICY "Authenticated users can join matches" ON match_participants FOR INSERT WITH CHECK (auth.uid() = player_id);
CREATE POLICY "Users can leave matches" ON match_participants FOR DELETE USING (auth.uid() = player_id);

CREATE POLICY "Ratings viewable by everyone" ON match_ratings FOR SELECT USING (true);
CREATE POLICY "Authenticated users can rate" ON match_ratings FOR INSERT WITH CHECK (auth.uid() = rater_id);

CREATE POLICY "Venues viewable by everyone" ON venues FOR SELECT USING (true);
CREATE POLICY "Venue owners can manage their venue" ON venues FOR ALL USING (auth.uid() = owner_id);

CREATE POLICY "Users see their own bookings" ON bookings FOR SELECT USING (
  auth.uid() = booked_by
  OR venue_id IN (SELECT id FROM venues WHERE owner_id = auth.uid())
);

-- -----------------------------------------------------------------------------
-- [RECONSTRUCTED] policies below. CLAUDE.md describes this behaviour and the
-- app depends on it, but no SQL for it exists in the repo.
-- -----------------------------------------------------------------------------

-- A participant must be able to update their own held-spot counts, and the
-- squad panel lets a creator adjust them too.
CREATE POLICY "Users can update their own participation" ON match_participants
  FOR UPDATE USING (auth.uid() = player_id);

CREATE POLICY "Teams viewable by everyone" ON match_teams FOR SELECT USING (true);
CREATE POLICY "Authenticated users can create teams" ON match_teams
  FOR INSERT WITH CHECK (auth.role() = 'authenticated');

-- Friendships: both sides can read and delete; only the addressee may accept;
-- only the requester may create.
CREATE POLICY "Users see their own friendships" ON friendships FOR SELECT USING (
  auth.uid() = requester_id OR auth.uid() = addressee_id
);
CREATE POLICY "Requester can create a friendship" ON friendships
  FOR INSERT WITH CHECK (auth.uid() = requester_id);
CREATE POLICY "Addressee can accept a friendship" ON friendships
  FOR UPDATE USING (auth.uid() = addressee_id);
CREATE POLICY "Either side can delete a friendship" ON friendships FOR DELETE USING (
  auth.uid() = requester_id OR auth.uid() = addressee_id
);

-- Notifications: anyone authenticated may send one (that is how a friend
-- request reaches its recipient); you only ever read or change your own.
CREATE POLICY "Authenticated users can send notifications" ON notifications
  FOR INSERT WITH CHECK (auth.role() = 'authenticated');
CREATE POLICY "Users see their own notifications" ON notifications
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users update their own notifications" ON notifications
  FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Users delete their own notifications" ON notifications
  FOR DELETE USING (auth.uid() = user_id);

-- Reports are write-only from the client: no SELECT policy on purpose.
CREATE POLICY "Users can file a report" ON user_reports
  FOR INSERT WITH CHECK (auth.uid() = reporter_id);

CREATE POLICY "Squads viewable by everyone" ON squads FOR SELECT USING (true);
CREATE POLICY "Squad members viewable by everyone" ON squad_members FOR SELECT USING (true);


-- =============================================================================
-- STORAGE  [RECONSTRUCTED]
--
-- Public `avatars` bucket, path pattern {userId}/avatar.{ext}. Write access is
-- scoped by making the first path segment the user's own id.
-- =============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', TRUE)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Avatar images are publicly readable" ON storage.objects
  FOR SELECT USING (bucket_id = 'avatars');

CREATE POLICY "Users can upload their own avatar" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "Users can replace their own avatar" ON storage.objects
  FOR UPDATE USING (
    bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "Users can delete their own avatar" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text
  );


-- =============================================================================
-- FUNCTIONS AND TRIGGERS
-- =============================================================================

-- -----------------------------------------------------------------------------
-- update_match_player_count  [VERIFIED]
--
-- Keeps matches.current_players in step with participant rows, by one per row,
-- and flips status to 'full' at capacity.
--
-- Known problem (MD-20): the DELETE branch resets status to 'open' and does
-- not release held spots, so a leaving player's extra_spots stay counted until
-- the client separately calls adjust_match_player_count. If that second call
-- fails, current_players drifts permanently.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION update_match_player_count()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE matches SET current_players = current_players + 1 WHERE id = NEW.match_id;
    IF (SELECT current_players FROM matches WHERE id = NEW.match_id)
       >= (SELECT max_players FROM matches WHERE id = NEW.match_id) THEN
      UPDATE matches SET status = 'full' WHERE id = NEW.match_id;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE matches
       SET current_players = GREATEST(current_players - 1, 0),
           status = 'open'
     WHERE id = OLD.match_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_participant_change ON match_participants;
CREATE TRIGGER on_participant_change
AFTER INSERT OR DELETE ON match_participants
FOR EACH ROW EXECUTE FUNCTION update_match_player_count();


-- -----------------------------------------------------------------------------
-- adjust_match_player_count  [RECONSTRUCTED]
--
-- Called by the client to add or release *held* squad spots, on top of the one
-- place the row trigger already counts. Reconstructed from its three call
-- sites in web/features/matches (join, leave, update held spots) and the
-- behaviour described in MD-20 and MD-31 — in particular that it does not
-- reliably move matches.status, which is why the UI derives fullness from the
-- participant rows instead.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION adjust_match_player_count(p_match_id UUID, p_delta INT)
RETURNS VOID AS $$
BEGIN
  UPDATE matches
     SET current_players = GREATEST(current_players + p_delta, 0)
   WHERE id = p_match_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;


-- -----------------------------------------------------------------------------
-- update_player_rating — ORIGINAL VERSION, SUPERSEDED. Do not use.
--
-- The first implementation was a plain running mean. It was replaced by a
-- bias-corrected, credibility-weighted EMA. The authoritative body now lives
-- in rating_weight_by_reviews.sql, and its trigger is created there.
--
-- It is recorded here only so the history is visible; rating_migration.sql
-- drops the original on_rating_inserted trigger. Creating it would overwrite
-- the current rating logic, so it is left commented out deliberately.
--
-- CREATE OR REPLACE FUNCTION update_player_rating() ... (see git history)
-- CREATE TRIGGER on_rating_inserted AFTER INSERT ON match_ratings ...
-- -----------------------------------------------------------------------------


-- #####################################################################
-- #   2/13  migrations/0001_constrain_enum_columns.sql
-- #  CHECK constraints mirroring shared/enums onto the five TEXT columns
-- #####################################################################

-- =============================================================================
-- 0001_constrain_enum_columns.sql — put the enums in the database
-- =============================================================================
--
-- WHY
--
-- Every constrained set of values now has exactly one TypeScript enum, one file
-- each, in shared/enums/. Four of them are backed by real Postgres enum types
-- (sport_type, match_status, account_type, team_side). Four more were plain
-- TEXT columns with nothing but a trailing comment naming the allowed values:
--
--   match_participants.status   -- confirmed, waitlist, cancelled
--   friendships.status          -- pending, accepted, blocked
--   bookings.status             -- pending, confirmed, cancelled
--   notifications.type          -- friend_request, friend_accepted, etc.
--
-- Nothing stopped a typo being written to any of them. This adds a CHECK
-- constraint to each, so the database enforces the same set the TypeScript
-- enum does. user_reports.reason gets one too.
--
-- WHY CHECK RATHER THAN A POSTGRES ENUM TYPE
--
-- A deliberate choice: adding a value to a Postgres enum is easy, but removing
-- or reordering one means recreating the type and every column using it. A
-- CHECK constraint is dropped and re-added in one statement. The TypeScript
-- enum stays the source of truth; this mirrors it.
--
-- BEFORE RUNNING THIS
--
-- Adding a CHECK to a table that already holds a violating row fails. Run this
-- first and compare the output against the lists below:
--
--   SELECT DISTINCT status FROM match_participants;
--   SELECT DISTINCT status FROM friendships;
--   SELECT DISTINCT status FROM bookings;
--   SELECT DISTINCT type   FROM notifications;
--   SELECT DISTINCT reason FROM user_reports;
--
-- Each constraint is added NOT VALID and then validated separately, so an
-- unexpected value fails on its own VALIDATE statement, naming the constraint,
-- instead of aborting everything. If one fails, fix or delete the offending
-- rows and re-run just that VALIDATE.
--
-- notifications.type includes 'rate_players', which nothing emits any more
-- (match_completed replaced it). Keep it: the DISTINCT query was run against
-- the live project on 2026-10-28 and rows do still use it, so dropping the
-- value would make this constraint reject existing data.
--
-- KEEPING THE TWO IN SYNC
--
-- Adding a value to an enum in shared/enums/ means dropping and re-adding the
-- matching constraint here, in the same unit of work. The constraint names
-- below exist so that is a two-line change.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- match_participants.status  <-  shared/enums/participantStatus.ts
-- -----------------------------------------------------------------------------

ALTER TABLE match_participants DROP CONSTRAINT IF EXISTS match_participants_status_check;
ALTER TABLE match_participants
  ADD CONSTRAINT match_participants_status_check
  CHECK (status IN ('confirmed', 'waitlist', 'cancelled')) NOT VALID;
ALTER TABLE match_participants VALIDATE CONSTRAINT match_participants_status_check;


-- -----------------------------------------------------------------------------
-- friendships.status  <-  shared/enums/friendshipStatus.ts
-- -----------------------------------------------------------------------------

ALTER TABLE friendships DROP CONSTRAINT IF EXISTS friendships_status_check;
ALTER TABLE friendships
  ADD CONSTRAINT friendships_status_check
  CHECK (status IN ('pending', 'accepted', 'blocked')) NOT VALID;
ALTER TABLE friendships VALIDATE CONSTRAINT friendships_status_check;


-- -----------------------------------------------------------------------------
-- bookings.status  <-  shared/enums/bookingStatus.ts
-- -----------------------------------------------------------------------------

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings
  ADD CONSTRAINT bookings_status_check
  CHECK (status IN ('pending', 'confirmed', 'cancelled')) NOT VALID;
ALTER TABLE bookings VALIDATE CONSTRAINT bookings_status_check;


-- -----------------------------------------------------------------------------
-- notifications.type  <-  shared/enums/notificationType.ts
--
-- match_completed and match_happened_check are inserted by DB functions
-- (notify_match_completion in match_completion_notifications.sql,
-- send_match_confirmation_check in match_confirmation.sql). Omitting either
-- would make those triggers fail at runtime.
--
-- rate_players is legacy — see the note at the top of this file.
-- -----------------------------------------------------------------------------

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type IN (
    'friend_request',
    'friend_accepted',
    'match_invite',
    'match_completed',        -- inserted by notify_match_completion()
    'match_happened_check',   -- inserted by send_match_confirmation_check()
    'result_disputed',
    'rate_players'            -- legacy, but live rows still use it
  )) NOT VALID;
ALTER TABLE notifications VALIDATE CONSTRAINT notifications_type_check;


-- -----------------------------------------------------------------------------
-- user_reports.reason  <-  shared/enums/reportReason.ts
-- -----------------------------------------------------------------------------

ALTER TABLE user_reports DROP CONSTRAINT IF EXISTS user_reports_reason_check;
ALTER TABLE user_reports
  ADD CONSTRAINT user_reports_reason_check
  CHECK (reason IN ('spam_scam', 'inappropriate_behavior', 'fake_profile', 'other')) NOT VALID;
ALTER TABLE user_reports VALIDATE CONSTRAINT user_reports_reason_check;


-- =============================================================================
-- Already constrained elsewhere, listed here so the full picture is in one
-- place:
--
--   match_results.submitter_team       CHECK (home, away)             rating_migration.sql
--   match_results.winner_side          CHECK (home, away, draw)       rating_migration.sql
--   match_results.counter_winner_side  CHECK (home, away, draw)       rating_migration.sql
--   match_results.status               CHECK (submitted, confirmed,
--                                             disputed, abandoned)    rating_migration.sql
--
--   profiles.account_type   account_type   (Postgres enum)
--   matches.status          match_status   (Postgres enum)
--   matches.sport           sport_type     (Postgres enum)
--   match_ratings.sport     sport_type     (Postgres enum)
--   player_ratings.sport    sport_type     (Postgres enum)
--   venues.sports           sport_type[]   (Postgres enum array)
--   match_teams.side        team_side      (Postgres enum)
-- =============================================================================


-- #####################################################################
-- #   3/13  rating_migration.sql
-- #  match_results + RLS; elo_rating/peer_rating/elo_applied; first EMA rating logic
-- #####################################################################

-- ============================================================
-- MatchD Hybrid Rating System Migration
-- Run this in Supabase SQL Editor (in order, top to bottom)
-- ============================================================


-- ============================================================
-- 1. ALTER player_ratings
-- ============================================================

-- Add sub-rating columns (default 2.0 — new "earn your rating" baseline)
ALTER TABLE player_ratings
  ADD COLUMN IF NOT EXISTS elo_rating  NUMERIC NOT NULL DEFAULT 2.0,
  ADD COLUMN IF NOT EXISTS peer_rating NUMERIC NOT NULL DEFAULT 2.0,
  ADD COLUMN IF NOT EXISTS elo_applied BOOLEAN NOT NULL DEFAULT FALSE;

-- Change default for `rating` column to 2.0 for new rows
ALTER TABLE player_ratings ALTER COLUMN rating SET DEFAULT 2.0;

-- New players (0 matches) get reset to 2.0 across all three columns
UPDATE player_ratings
  SET rating = 2.0, elo_rating = 2.0, peer_rating = 2.0
  WHERE total_matches = 0;


-- ============================================================
-- 2. CREATE match_results TABLE
-- ============================================================

CREATE TABLE IF NOT EXISTS match_results (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id             UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  submitted_by         UUID NOT NULL REFERENCES profiles(id),
  submitter_team       TEXT NOT NULL CHECK (submitter_team IN ('home', 'away')),
  home_score           INT  NOT NULL CHECK (home_score >= 0),
  away_score           INT  NOT NULL CHECK (away_score >= 0),
  winner_side          TEXT NOT NULL CHECK (winner_side IN ('home', 'away', 'draw')),
  status               TEXT NOT NULL DEFAULT 'submitted'
                         CHECK (status IN ('submitted', 'confirmed', 'disputed', 'abandoned')),
  counter_submitted_by UUID REFERENCES profiles(id),
  counter_home_score   INT  CHECK (counter_home_score >= 0),
  counter_away_score   INT  CHECK (counter_away_score >= 0),
  counter_winner_side  TEXT CHECK (counter_winner_side IN ('home', 'away', 'draw')),
  elo_applied          BOOLEAN NOT NULL DEFAULT FALSE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(match_id)
);

-- Enable RLS
ALTER TABLE match_results ENABLE ROW LEVEL SECURITY;

-- Only match participants can view
CREATE POLICY "Participants can view match result"
  ON match_results FOR SELECT
  USING (
    auth.uid() IN (
      SELECT player_id FROM match_participants WHERE match_id = match_results.match_id
    )
  );

-- A participant can submit (INSERT) — app logic ensures correct submitter_team
CREATE POLICY "Participants can submit result"
  ON match_results FOR INSERT
  WITH CHECK (
    auth.uid() = submitted_by AND
    auth.uid() IN (
      SELECT player_id FROM match_participants WHERE match_id = match_results.match_id
    )
  );

-- Any participant can UPDATE (accept / dispute / reject) — app logic enforces whose turn
CREATE POLICY "Participants can update result"
  ON match_results FOR UPDATE
  USING (
    auth.uid() IN (
      SELECT player_id FROM match_participants WHERE match_id = match_results.match_id
    )
  );


-- ============================================================
-- 3. REPLACE update_player_rating TRIGGER (peer EMA + bias correction)
-- ============================================================

-- Drop old trigger and function
DROP TRIGGER IF EXISTS update_player_rating ON match_ratings;
DROP TRIGGER IF EXISTS on_match_rating_insert ON match_ratings;
DROP FUNCTION IF EXISTS update_player_rating() CASCADE;

-- NOTE: hardened version (upward-correction cap + rater credibility weight).
-- Kept in sync with rating_hardening.sql — edit both together.
CREATE OR REPLACE FUNCTION update_player_rating()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_peer_old    NUMERIC;
  v_elo_old     NUMERIC;
  v_elo_applied BOOLEAN;
  v_rater_avg   NUMERIC;
  v_correction  NUMERIC;
  v_adj_score   NUMERIC;
  v_distinct    INT;
  v_cred        NUMERIC;
  v_eff_alpha   NUMERIC;
  v_peer_new    NUMERIC;
  v_team_size   INT;
  v_w_elo       NUMERIC;
  v_combined    NUMERIC;
  alpha      CONSTANT NUMERIC := 0.18;   -- base learning rate
  boost_cap  CONSTANT NUMERIC := 1.0;    -- max UPWARD bias correction
  cred_full  CONSTANT NUMERIC := 4;      -- distinct ratees for full credibility
  cred_floor CONSTANT NUMERIC := 0.25;   -- min credibility weight (new/narrow raters)
BEGIN
  -- Only process INSERT (skip upsert UPDATE path — score correction doesn't re-apply EMA)
  IF TG_OP = 'UPDATE' THEN
    RETURN NEW;
  END IF;

  -- Ensure a player_ratings row exists; create with defaults if not
  INSERT INTO player_ratings (player_id, sport, rating, peer_rating, elo_rating, elo_applied, rating_count, total_matches, wins)
  VALUES (NEW.rated_player_id, NEW.sport, 2.0, 2.0, 2.0, FALSE, 0, 0, 0)
  ON CONFLICT (player_id, sport) DO NOTHING;

  -- Fetch current state
  SELECT peer_rating, elo_rating, elo_applied
  INTO v_peer_old, v_elo_old, v_elo_applied
  FROM player_ratings
  WHERE player_id = NEW.rated_player_id AND sport = NEW.sport;

  -- Bias correction: rater's lifetime average EXCLUDING the current row
  SELECT AVG(score) INTO v_rater_avg
  FROM match_ratings
  WHERE rater_id = NEW.rater_id
    AND id != NEW.id;

  -- Bias correction with the UPWARD boost capped
  IF v_rater_avg IS NULL THEN
    -- First-ever rating from this rater — no correction data yet
    v_adj_score := NEW.score;
  ELSE
    v_correction := 5.0 - v_rater_avg;           -- + boosts harsh raters, - suppresses generous ones
    IF v_correction > boost_cap THEN             -- cap ONLY the upward boost
      v_correction := boost_cap;
    END IF;
    v_adj_score := NEW.score + v_correction;
    v_adj_score := GREATEST(1.0, LEAST(10.0, v_adj_score));
  END IF;

  -- Credibility: how many DISTINCT players this rater has rated before
  SELECT COUNT(DISTINCT rated_player_id) INTO v_distinct
  FROM match_ratings
  WHERE rater_id = NEW.rater_id AND id != NEW.id;

  v_cred      := LEAST(1.0, GREATEST(cred_floor, v_distinct::NUMERIC / cred_full));
  v_eff_alpha := alpha * v_cred;

  -- EMA peer update with the credibility-scaled learning rate
  v_peer_new := (1.0 - v_eff_alpha) * v_peer_old + v_eff_alpha * v_adj_score;
  v_peer_new := GREATEST(1.0, LEAST(10.0, v_peer_new));

  -- Combined rating
  IF v_elo_applied THEN
    SELECT team_size INTO v_team_size FROM matches WHERE id = NEW.match_id;
    v_w_elo   := 0.8 / (1.0 + 0.5 * LN(GREATEST(v_team_size::NUMERIC, 1.0)));
    v_combined := v_w_elo * v_elo_old + (1.0 - v_w_elo) * v_peer_new;
  ELSE
    v_combined := v_peer_new;
  END IF;
  v_combined := GREATEST(1.0, LEAST(10.0, v_combined));

  UPDATE player_ratings
  SET peer_rating  = v_peer_new,
      rating       = v_combined,
      rating_count = rating_count + 1
  WHERE player_id = NEW.rated_player_id AND sport = NEW.sport;

  RETURN NEW;
END;
$$;

CREATE TRIGGER update_player_rating
  AFTER INSERT OR UPDATE ON match_ratings
  FOR EACH ROW
  EXECUTE FUNCTION update_player_rating();


-- ============================================================
-- 4. CREATE update_elo_rating TRIGGER (fires on confirmed/abandoned result)
-- ============================================================

DROP TRIGGER IF EXISTS update_elo_rating ON match_results;

CREATE OR REPLACE FUNCTION update_elo_rating()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_match_id     UUID;
  v_sport        sport_type;
  v_team_size    INT;
  v_final_winner TEXT;
  v_home_team_id UUID;
  v_away_team_id UUID;
  v_w_elo        NUMERIC;
  v_w_peer       NUMERIC;
  v_K            NUMERIC;
  v_home_avg_elo NUMERIC;
  v_away_avg_elo NUMERIC;
  v_E_home       NUMERIC;
  v_E_away       NUMERIC;
  rec            RECORD;
  v_elo_old      NUMERIC;
  v_peer_old     NUMERIC;
  v_S            NUMERIC;
  v_E            NUMERIC;
  v_elo_new      NUMERIC;
  v_combined     NUMERIC;
BEGIN
  -- Must be an UPDATE (never fires on INSERT)
  IF TG_OP != 'UPDATE' THEN RETURN NEW; END IF;

  -- Only process the first transition into a terminal state
  IF NEW.status NOT IN ('confirmed', 'abandoned') THEN RETURN NEW; END IF;
  IF OLD.status IN ('confirmed', 'abandoned')     THEN RETURN NEW; END IF;

  v_match_id := NEW.match_id;

  SELECT sport, team_size INTO v_sport, v_team_size
  FROM matches WHERE id = v_match_id;

  -- ABANDONED: match happened but result was unresolved.
  -- Increment total_matches (counts toward the display gate) but do NOT apply Elo.
  IF NEW.status = 'abandoned' THEN
    FOR rec IN
      SELECT mp.player_id
      FROM match_participants mp
      WHERE mp.match_id = v_match_id AND mp.status = 'confirmed'
    LOOP
      INSERT INTO player_ratings
        (player_id, sport, rating, peer_rating, elo_rating, elo_applied, rating_count, total_matches, wins)
      VALUES
        (rec.player_id, v_sport, 2.0, 2.0, 2.0, FALSE, 0, 0, 0)
      ON CONFLICT (player_id, sport) DO NOTHING;

      UPDATE player_ratings
         SET total_matches = total_matches + 1
       WHERE player_id = rec.player_id AND sport = v_sport;
    END LOOP;
    RETURN NEW;
  END IF;

  -- CONFIRMED: apply full Elo update.

  -- Authoritative winner: use counter if Team B's counter was accepted
  IF NEW.counter_submitted_by IS NOT NULL THEN
    v_final_winner := NEW.counter_winner_side;
  ELSE
    v_final_winner := NEW.winner_side;
  END IF;

  SELECT id INTO v_home_team_id FROM match_teams WHERE match_id = v_match_id AND side = 'home';
  SELECT id INTO v_away_team_id FROM match_teams WHERE match_id = v_match_id AND side = 'away';

  v_K      := 0.8 / SQRT(GREATEST(v_team_size::NUMERIC, 1.0));
  v_w_elo  := 0.8 / (1.0 + 0.5 * LN(GREATEST(v_team_size::NUMERIC, 1.0)));
  v_w_peer := 1.0 - v_w_elo;

  SELECT AVG(pr.elo_rating) INTO v_home_avg_elo
  FROM match_participants mp2
  JOIN player_ratings pr ON pr.player_id = mp2.player_id AND pr.sport = v_sport
  WHERE mp2.match_id = v_match_id AND mp2.team_id = v_home_team_id AND mp2.status = 'confirmed';

  SELECT AVG(pr.elo_rating) INTO v_away_avg_elo
  FROM match_participants mp2
  JOIN player_ratings pr ON pr.player_id = mp2.player_id AND pr.sport = v_sport
  WHERE mp2.match_id = v_match_id AND mp2.team_id = v_away_team_id AND mp2.status = 'confirmed';

  IF v_home_avg_elo IS NULL THEN v_home_avg_elo := 2.0; END IF;
  IF v_away_avg_elo IS NULL THEN v_away_avg_elo := 2.0; END IF;

  v_E_home := 1.0 / (1.0 + POWER(10.0, (v_away_avg_elo - v_home_avg_elo) / 3.0));
  v_E_away := 1.0 - v_E_home;

  FOR rec IN
    SELECT mp.player_id, mt.side AS team_side
    FROM match_participants mp
    JOIN match_teams mt ON mt.id = mp.team_id
    WHERE mp.match_id = v_match_id AND mp.status = 'confirmed'
  LOOP
    INSERT INTO player_ratings
      (player_id, sport, rating, peer_rating, elo_rating, elo_applied, rating_count, total_matches, wins)
    VALUES
      (rec.player_id, v_sport, 2.0, 2.0, 2.0, FALSE, 0, 0, 0)
    ON CONFLICT (player_id, sport) DO NOTHING;

    SELECT elo_rating, peer_rating
      INTO v_elo_old, v_peer_old
      FROM player_ratings
     WHERE player_id = rec.player_id AND sport = v_sport;

    IF rec.team_side = 'home' THEN
      v_E := v_E_home;
      IF    v_final_winner = 'home' THEN v_S := 1.0;
      ELSIF v_final_winner = 'away' THEN v_S := 0.0;
      ELSE                               v_S := 0.5;
      END IF;
    ELSE
      v_E := v_E_away;
      IF    v_final_winner = 'away' THEN v_S := 1.0;
      ELSIF v_final_winner = 'home' THEN v_S := 0.0;
      ELSE                               v_S := 0.5;
      END IF;
    END IF;

    v_elo_new  := GREATEST(1.0, LEAST(10.0, v_elo_old + v_K * (v_S - v_E)));
    v_combined := GREATEST(1.0, LEAST(10.0, v_w_elo * v_elo_new + v_w_peer * v_peer_old));

    UPDATE player_ratings
       SET elo_rating    = v_elo_new,
           rating        = v_combined,
           elo_applied   = TRUE,
           total_matches = total_matches + 1,
           wins          = wins + CASE WHEN v_S = 1.0 THEN 1 ELSE 0 END
     WHERE player_id = rec.player_id AND sport = v_sport;
  END LOOP;

  NEW.elo_applied := TRUE;
  RETURN NEW;
END;
$$;

CREATE TRIGGER update_elo_rating
  BEFORE UPDATE ON match_results
  FOR EACH ROW
  EXECUTE FUNCTION update_elo_rating();


-- #####################################################################
-- #   4/13  rating_precision.sql
-- #  Widens the three rating columns to NUMERIC(5,3)
-- #####################################################################

-- ============================================================
-- Rating precision: store to 3 decimals (.001)
-- Run in Supabase SQL Editor
--
-- The app DISPLAYS ratings at 1 decimal (.1) via toFixed(1),
-- but we want the underlying value stored at .001 so the small
-- Elo movements accumulate accurately instead of being rounded
-- away at .1 granularity.
--
-- NUMERIC(5,3) holds up to 99.999 — plenty for the 1.000–10.000
-- range — and Postgres rounds every write to 3 decimals.
-- ============================================================

ALTER TABLE player_ratings
  ALTER COLUMN rating      TYPE NUMERIC(5,3),
  ALTER COLUMN elo_rating  TYPE NUMERIC(5,3),
  ALTER COLUMN peer_rating TYPE NUMERIC(5,3);

-- Normalise any existing rows to 3 decimals
UPDATE player_ratings
   SET rating      = ROUND(rating, 3),
       elo_rating  = ROUND(elo_rating, 3),
       peer_rating = ROUND(peer_rating, 3);


-- #####################################################################
-- #   5/13  rating_hardening.sql
-- #  Upward boost cap and rater-credibility weighting
-- #####################################################################

-- ============================================================
-- Peer rating hardening
-- Run in Supabase SQL Editor
--
-- Replaces update_player_rating with a sybil-resistant version.
-- The trigger binding on match_ratings is preserved by
-- CREATE OR REPLACE (no need to recreate the trigger).
--
-- Two changes vs the original bias correction:
--   • UPWARD-CORRECTION CAP (boost_cap): bias correction may suppress
--     a generous rater without limit, but may BOOST a harsh rater's
--     score by at most +boost_cap. Closes the "lowball your own
--     history, then inflate a target" amplification exploit.
--   • RATER CREDIBILITY WEIGHT: the EMA learning rate is scaled by how
--     many DISTINCT players the rater has rated. A sock-puppet that
--     only ever rates one friend gets minimal pull (cred_floor); full
--     pull is reached at cred_full distinct ratees.
--
-- Tunable constants are declared at the top of the function body.
-- ============================================================

CREATE OR REPLACE FUNCTION update_player_rating()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_peer_old    NUMERIC;
  v_elo_old     NUMERIC;
  v_elo_applied BOOLEAN;
  v_rater_avg   NUMERIC;
  v_correction  NUMERIC;
  v_adj_score   NUMERIC;
  v_distinct    INT;
  v_cred        NUMERIC;
  v_eff_alpha   NUMERIC;
  v_peer_new    NUMERIC;
  v_team_size   INT;
  v_w_elo       NUMERIC;
  v_combined    NUMERIC;
  alpha      CONSTANT NUMERIC := 0.18;   -- base learning rate
  boost_cap  CONSTANT NUMERIC := 1.0;    -- max UPWARD bias correction
  cred_full  CONSTANT NUMERIC := 4;      -- distinct ratees for full credibility
  cred_floor CONSTANT NUMERIC := 0.25;   -- min credibility weight (new/narrow raters)
BEGIN
  -- Only process INSERT (skip upsert UPDATE path)
  IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;

  -- Ensure a player_ratings row exists
  INSERT INTO player_ratings
    (player_id, sport, rating, peer_rating, elo_rating, elo_applied, rating_count, total_matches, wins)
  VALUES (NEW.rated_player_id, NEW.sport, 2.0, 2.0, 2.0, FALSE, 0, 0, 0)
  ON CONFLICT (player_id, sport) DO NOTHING;

  SELECT peer_rating, elo_rating, elo_applied
    INTO v_peer_old, v_elo_old, v_elo_applied
    FROM player_ratings
   WHERE player_id = NEW.rated_player_id AND sport = NEW.sport;

  -- Rater's lifetime average (excluding the current row)
  SELECT AVG(score) INTO v_rater_avg
    FROM match_ratings
   WHERE rater_id = NEW.rater_id AND id != NEW.id;

  -- Bias correction with the UPWARD boost capped
  IF v_rater_avg IS NULL THEN
    v_adj_score := NEW.score;                    -- no history yet
  ELSE
    v_correction := 5.0 - v_rater_avg;           -- + boosts harsh raters, - suppresses generous ones
    IF v_correction > boost_cap THEN             -- cap ONLY the upward boost
      v_correction := boost_cap;
    END IF;
    v_adj_score := NEW.score + v_correction;
    v_adj_score := GREATEST(1.0, LEAST(10.0, v_adj_score));
  END IF;

  -- Credibility: how many DISTINCT players this rater has rated before
  SELECT COUNT(DISTINCT rated_player_id) INTO v_distinct
    FROM match_ratings
   WHERE rater_id = NEW.rater_id AND id != NEW.id;

  v_cred      := LEAST(1.0, GREATEST(cred_floor, v_distinct::NUMERIC / cred_full));
  v_eff_alpha := alpha * v_cred;

  -- EMA with the credibility-scaled learning rate
  v_peer_new := (1.0 - v_eff_alpha) * v_peer_old + v_eff_alpha * v_adj_score;
  v_peer_new := GREATEST(1.0, LEAST(10.0, v_peer_new));

  -- Combined rating
  IF v_elo_applied THEN
    SELECT team_size INTO v_team_size FROM matches WHERE id = NEW.match_id;
    v_w_elo    := 0.8 / (1.0 + 0.5 * LN(GREATEST(v_team_size::NUMERIC, 1.0)));
    v_combined := v_w_elo * v_elo_old + (1.0 - v_w_elo) * v_peer_new;
  ELSE
    v_combined := v_peer_new;
  END IF;
  v_combined := GREATEST(1.0, LEAST(10.0, v_combined));

  UPDATE player_ratings
     SET peer_rating  = v_peer_new,
         rating       = v_combined,
         rating_count = rating_count + 1
   WHERE player_id = NEW.rated_player_id AND sport = NEW.sport;

  RETURN NEW;
END;
$$;


-- #####################################################################
-- #   6/13  elo_trigger_fix.sql
-- #  Creates the update_elo_rating TRIGGER (the body is replaced by the next file)
-- #####################################################################

-- ============================================================
-- Elo trigger fix
-- Run in Supabase SQL Editor
--
-- Fixes:
--   1. Elo must only apply when result status transitions to
--      'confirmed' — never on INSERT or any other status change.
--   2. total_matches now also increments on 'abandoned' so
--      disputed/unresolved matches still count toward the
--      5-match display gate.
-- ============================================================

DROP TRIGGER IF EXISTS update_elo_rating ON match_results;
DROP FUNCTION IF EXISTS update_elo_rating() CASCADE;

CREATE OR REPLACE FUNCTION update_elo_rating()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_match_id     UUID;
  v_sport        sport_type;
  v_team_size    INT;
  v_final_winner TEXT;
  v_home_team_id UUID;
  v_away_team_id UUID;
  v_w_elo        NUMERIC;
  v_w_peer       NUMERIC;
  v_K            NUMERIC;
  v_home_avg_elo NUMERIC;
  v_away_avg_elo NUMERIC;
  v_E_home       NUMERIC;
  v_E_away       NUMERIC;
  rec            RECORD;
  v_elo_old      NUMERIC;
  v_peer_old     NUMERIC;
  v_S            NUMERIC;
  v_E            NUMERIC;
  v_elo_new      NUMERIC;
  v_combined     NUMERIC;
BEGIN
  -- Must be an UPDATE (not INSERT or DELETE)
  IF TG_OP != 'UPDATE' THEN RETURN NEW; END IF;

  -- Only process the first transition into a terminal state
  IF NEW.status NOT IN ('confirmed', 'abandoned') THEN RETURN NEW; END IF;
  IF OLD.status IN ('confirmed', 'abandoned')     THEN RETURN NEW; END IF;

  v_match_id := NEW.match_id;

  SELECT sport, team_size INTO v_sport, v_team_size
  FROM matches WHERE id = v_match_id;

  -- ── ABANDONED: match happened but result was disputed and unresolved ──
  -- Increment total_matches so the match counts toward the display gate;
  -- do NOT touch elo_rating or the combined rating.
  IF NEW.status = 'abandoned' THEN
    FOR rec IN
      SELECT mp.player_id
      FROM match_participants mp
      WHERE mp.match_id = v_match_id AND mp.status = 'confirmed'
    LOOP
      INSERT INTO player_ratings
        (player_id, sport, rating, peer_rating, elo_rating, elo_applied, rating_count, total_matches, wins)
      VALUES
        (rec.player_id, v_sport, 2.0, 2.0, 2.0, FALSE, 0, 0, 0)
      ON CONFLICT (player_id, sport) DO NOTHING;

      UPDATE player_ratings
         SET total_matches = total_matches + 1
       WHERE player_id = rec.player_id AND sport = v_sport;
    END LOOP;
    RETURN NEW;
  END IF;

  -- ── CONFIRMED: apply full Elo update ──

  -- Authoritative winner: use counter if Team B's counter was accepted
  IF NEW.counter_submitted_by IS NOT NULL THEN
    v_final_winner := NEW.counter_winner_side;
  ELSE
    v_final_winner := NEW.winner_side;
  END IF;

  SELECT id INTO v_home_team_id FROM match_teams WHERE match_id = v_match_id AND side = 'home';
  SELECT id INTO v_away_team_id FROM match_teams WHERE match_id = v_match_id AND side = 'away';

  -- K-factor dampened by team size
  v_K      := 0.8 / SQRT(GREATEST(v_team_size::NUMERIC, 1.0));
  v_w_elo  := 0.8 / (1.0 + 0.5 * LN(GREATEST(v_team_size::NUMERIC, 1.0)));
  v_w_peer := 1.0 - v_w_elo;

  -- Team average Elo (used for expected-score calculation)
  SELECT AVG(pr.elo_rating) INTO v_home_avg_elo
  FROM match_participants mp2
  JOIN player_ratings pr ON pr.player_id = mp2.player_id AND pr.sport = v_sport
  WHERE mp2.match_id = v_match_id AND mp2.team_id = v_home_team_id AND mp2.status = 'confirmed';

  SELECT AVG(pr.elo_rating) INTO v_away_avg_elo
  FROM match_participants mp2
  JOIN player_ratings pr ON pr.player_id = mp2.player_id AND pr.sport = v_sport
  WHERE mp2.match_id = v_match_id AND mp2.team_id = v_away_team_id AND mp2.status = 'confirmed';

  IF v_home_avg_elo IS NULL THEN v_home_avg_elo := 2.0; END IF;
  IF v_away_avg_elo IS NULL THEN v_away_avg_elo := 2.0; END IF;

  v_E_home := 1.0 / (1.0 + POWER(10.0, (v_away_avg_elo - v_home_avg_elo) / 3.0));
  v_E_away := 1.0 - v_E_home;

  -- Update each confirmed participant
  FOR rec IN
    SELECT mp.player_id, mt.side AS team_side
    FROM match_participants mp
    JOIN match_teams mt ON mt.id = mp.team_id
    WHERE mp.match_id = v_match_id AND mp.status = 'confirmed'
  LOOP
    INSERT INTO player_ratings
      (player_id, sport, rating, peer_rating, elo_rating, elo_applied, rating_count, total_matches, wins)
    VALUES
      (rec.player_id, v_sport, 2.0, 2.0, 2.0, FALSE, 0, 0, 0)
    ON CONFLICT (player_id, sport) DO NOTHING;

    SELECT elo_rating, peer_rating
      INTO v_elo_old, v_peer_old
      FROM player_ratings
     WHERE player_id = rec.player_id AND sport = v_sport;

    IF rec.team_side = 'home' THEN
      v_E := v_E_home;
      IF    v_final_winner = 'home' THEN v_S := 1.0;
      ELSIF v_final_winner = 'away' THEN v_S := 0.0;
      ELSE                               v_S := 0.5;
      END IF;
    ELSE
      v_E := v_E_away;
      IF    v_final_winner = 'away' THEN v_S := 1.0;
      ELSIF v_final_winner = 'home' THEN v_S := 0.0;
      ELSE                               v_S := 0.5;
      END IF;
    END IF;

    v_elo_new  := GREATEST(1.0, LEAST(10.0, v_elo_old + v_K * (v_S - v_E)));
    v_combined := GREATEST(1.0, LEAST(10.0, v_w_elo * v_elo_new + v_w_peer * v_peer_old));

    UPDATE player_ratings
       SET elo_rating    = v_elo_new,
           rating        = v_combined,
           elo_applied   = TRUE,
           total_matches = total_matches + 1,
           wins          = wins + CASE WHEN v_S = 1.0 THEN 1 ELSE 0 END
     WHERE player_id = rec.player_id AND sport = v_sport;
  END LOOP;

  NEW.elo_applied := TRUE;
  RETURN NEW;
END;
$$;

CREATE TRIGGER update_elo_rating
  BEFORE UPDATE ON match_results
  FOR EACH ROW
  EXECUTE FUNCTION update_elo_rating();


-- #####################################################################
-- #   7/13  rating_weight_by_reviews.sql
-- #  AUTHORITATIVE update_player_rating and update_elo_rating bodies
-- #####################################################################

-- ============================================================
-- Blend weight by reviews RECEIVED (replaces team-size weight)
-- Run in Supabase SQL Editor
--
-- Supersedes the w_elo formula in rating_hardening.sql and
-- elo_trigger_fix.sql (everything else in those functions is
-- preserved verbatim).
--
-- OLD: rating = w_elo*elo + (1-w_elo)*peer with
--      w_elo = 0.8 / (1 + 0.5*ln(team_size)) — i.e. the weight came
--      from the team size of WHATEVER match last recomputed the
--      rating, so a player mixing formats saw their displayed
--      rating jump with no new information.
--
-- NEW: the review side's weight grows with how many reviews the
--      player has actually RECEIVED in that sport (rating_count):
--
--        w_peer = LEAST(0.6, n / (n + 4))      n = reviews received
--        rating = (1 - w_peer)*elo + w_peer*peer
--
--        n=0 -> all Elo (no review info exists yet)
--        n=1 -> 0.20 review / 0.80 Elo   (after one 1v1)
--        n=4 -> 0.50 / 0.50              (after one 5v5: 2 teammates
--                                         + 2 opponents review you)
--        n>=6 -> capped at 0.60 review / 0.40 Elo, so confirmed
--                results always keep influence
--
--      rating_count only ever grows, so the weight is stable and
--      monotonic — no more format-dependent jumps.
--
-- Mirrored by web/supabase/rating_sim.py — keep both in sync.
-- ============================================================


-- ============================================================
-- 1. update_player_rating  (peer trigger, fires on review INSERT)
-- ============================================================

CREATE OR REPLACE FUNCTION update_player_rating()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_peer_old    NUMERIC;
  v_elo_old     NUMERIC;
  v_elo_applied BOOLEAN;
  v_count_old   INT;
  v_rater_avg   NUMERIC;
  v_correction  NUMERIC;
  v_adj_score   NUMERIC;
  v_distinct    INT;
  v_cred        NUMERIC;
  v_eff_alpha   NUMERIC;
  v_peer_new    NUMERIC;
  v_n           NUMERIC;
  v_w_peer      NUMERIC;
  v_combined    NUMERIC;
  alpha      CONSTANT NUMERIC := 0.18;   -- base learning rate
  boost_cap  CONSTANT NUMERIC := 1.0;    -- max UPWARD bias correction
  cred_full  CONSTANT NUMERIC := 4;      -- distinct ratees for full credibility
  cred_floor CONSTANT NUMERIC := 0.25;   -- min credibility weight (new/narrow raters)
  w_peer_cap CONSTANT NUMERIC := 0.6;    -- max review weight in the blend
  w_half     CONSTANT NUMERIC := 4.0;    -- reviews received for a 50/50 blend
BEGIN
  -- Only process INSERT (skip upsert UPDATE path)
  IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;

  -- Ensure a player_ratings row exists
  INSERT INTO player_ratings
    (player_id, sport, rating, peer_rating, elo_rating, elo_applied, rating_count, total_matches, wins)
  VALUES (NEW.rated_player_id, NEW.sport, 2.0, 2.0, 2.0, FALSE, 0, 0, 0)
  ON CONFLICT (player_id, sport) DO NOTHING;

  SELECT peer_rating, elo_rating, elo_applied, rating_count
    INTO v_peer_old, v_elo_old, v_elo_applied, v_count_old
    FROM player_ratings
   WHERE player_id = NEW.rated_player_id AND sport = NEW.sport;

  -- Rater's lifetime average (excluding the current row)
  SELECT AVG(score) INTO v_rater_avg
    FROM match_ratings
   WHERE rater_id = NEW.rater_id AND id != NEW.id;

  -- Bias correction with the UPWARD boost capped
  IF v_rater_avg IS NULL THEN
    v_adj_score := NEW.score;                    -- no history yet
  ELSE
    v_correction := 5.0 - v_rater_avg;           -- + boosts harsh raters, - suppresses generous ones
    IF v_correction > boost_cap THEN             -- cap ONLY the upward boost
      v_correction := boost_cap;
    END IF;
    v_adj_score := NEW.score + v_correction;
    v_adj_score := GREATEST(1.0, LEAST(10.0, v_adj_score));
  END IF;

  -- Credibility: how many DISTINCT players this rater has rated before
  SELECT COUNT(DISTINCT rated_player_id) INTO v_distinct
    FROM match_ratings
   WHERE rater_id = NEW.rater_id AND id != NEW.id;

  v_cred      := LEAST(1.0, GREATEST(cred_floor, v_distinct::NUMERIC / cred_full));
  v_eff_alpha := alpha * v_cred;

  -- EMA with the credibility-scaled learning rate
  v_peer_new := (1.0 - v_eff_alpha) * v_peer_old + v_eff_alpha * v_adj_score;
  v_peer_new := GREATEST(1.0, LEAST(10.0, v_peer_new));

  -- Combined rating: review weight grows with reviews RECEIVED
  -- (v_count_old + 1 includes the review being inserted right now)
  IF v_elo_applied THEN
    v_n        := (v_count_old + 1)::NUMERIC;
    v_w_peer   := LEAST(w_peer_cap, v_n / (v_n + w_half));
    v_combined := (1.0 - v_w_peer) * v_elo_old + v_w_peer * v_peer_new;
  ELSE
    v_combined := v_peer_new;
  END IF;
  v_combined := GREATEST(1.0, LEAST(10.0, v_combined));

  UPDATE player_ratings
     SET peer_rating  = v_peer_new,
         rating       = v_combined,
         rating_count = rating_count + 1
   WHERE player_id = NEW.rated_player_id AND sport = NEW.sport;

  RETURN NEW;
END;
$$;


-- ============================================================
-- 2. update_elo_rating  (Elo trigger, fires on confirmed/abandoned)
-- ============================================================

CREATE OR REPLACE FUNCTION update_elo_rating()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_match_id     UUID;
  v_sport        sport_type;
  v_team_size    INT;
  v_final_winner TEXT;
  v_home_team_id UUID;
  v_away_team_id UUID;
  v_K            NUMERIC;
  v_home_avg_elo NUMERIC;
  v_away_avg_elo NUMERIC;
  v_E_home       NUMERIC;
  v_E_away       NUMERIC;
  rec            RECORD;
  v_elo_old      NUMERIC;
  v_peer_old     NUMERIC;
  v_count        INT;
  v_w_peer       NUMERIC;
  v_S            NUMERIC;
  v_E            NUMERIC;
  v_elo_new      NUMERIC;
  v_combined     NUMERIC;
  w_peer_cap CONSTANT NUMERIC := 0.6;    -- max review weight in the blend
  w_half     CONSTANT NUMERIC := 4.0;    -- reviews received for a 50/50 blend
BEGIN
  -- Must be an UPDATE (not INSERT or DELETE)
  IF TG_OP != 'UPDATE' THEN RETURN NEW; END IF;

  -- Only process the first transition into a terminal state
  IF NEW.status NOT IN ('confirmed', 'abandoned') THEN RETURN NEW; END IF;
  IF OLD.status IN ('confirmed', 'abandoned')     THEN RETURN NEW; END IF;

  v_match_id := NEW.match_id;

  SELECT sport, team_size INTO v_sport, v_team_size
  FROM matches WHERE id = v_match_id;

  -- ── ABANDONED: match happened but result was disputed and unresolved ──
  IF NEW.status = 'abandoned' THEN
    FOR rec IN
      SELECT mp.player_id
      FROM match_participants mp
      WHERE mp.match_id = v_match_id AND mp.status = 'confirmed'
    LOOP
      INSERT INTO player_ratings
        (player_id, sport, rating, peer_rating, elo_rating, elo_applied, rating_count, total_matches, wins)
      VALUES
        (rec.player_id, v_sport, 2.0, 2.0, 2.0, FALSE, 0, 0, 0)
      ON CONFLICT (player_id, sport) DO NOTHING;

      UPDATE player_ratings
         SET total_matches = total_matches + 1
       WHERE player_id = rec.player_id AND sport = v_sport;
    END LOOP;
    RETURN NEW;
  END IF;

  -- ── CONFIRMED: apply full Elo update ──

  -- Authoritative winner: use counter if Team B's counter was accepted
  IF NEW.counter_submitted_by IS NOT NULL THEN
    v_final_winner := NEW.counter_winner_side;
  ELSE
    v_final_winner := NEW.winner_side;
  END IF;

  SELECT id INTO v_home_team_id FROM match_teams WHERE match_id = v_match_id AND side = 'home';
  SELECT id INTO v_away_team_id FROM match_teams WHERE match_id = v_match_id AND side = 'away';

  -- K-factor still dampened by team size (a 5v5 result says less about
  -- each individual than a 1v1 result) — only the BLEND weight changed.
  v_K := 0.8 / SQRT(GREATEST(v_team_size::NUMERIC, 1.0));

  -- Team average Elo (used for expected-score calculation)
  SELECT AVG(pr.elo_rating) INTO v_home_avg_elo
  FROM match_participants mp2
  JOIN player_ratings pr ON pr.player_id = mp2.player_id AND pr.sport = v_sport
  WHERE mp2.match_id = v_match_id AND mp2.team_id = v_home_team_id AND mp2.status = 'confirmed';

  SELECT AVG(pr.elo_rating) INTO v_away_avg_elo
  FROM match_participants mp2
  JOIN player_ratings pr ON pr.player_id = mp2.player_id AND pr.sport = v_sport
  WHERE mp2.match_id = v_match_id AND mp2.team_id = v_away_team_id AND mp2.status = 'confirmed';

  IF v_home_avg_elo IS NULL THEN v_home_avg_elo := 2.0; END IF;
  IF v_away_avg_elo IS NULL THEN v_away_avg_elo := 2.0; END IF;

  v_E_home := 1.0 / (1.0 + POWER(10.0, (v_away_avg_elo - v_home_avg_elo) / 3.0));
  v_E_away := 1.0 - v_E_home;

  -- Update each confirmed participant
  FOR rec IN
    SELECT mp.player_id, mt.side AS team_side
    FROM match_participants mp
    JOIN match_teams mt ON mt.id = mp.team_id
    WHERE mp.match_id = v_match_id AND mp.status = 'confirmed'
  LOOP
    INSERT INTO player_ratings
      (player_id, sport, rating, peer_rating, elo_rating, elo_applied, rating_count, total_matches, wins)
    VALUES
      (rec.player_id, v_sport, 2.0, 2.0, 2.0, FALSE, 0, 0, 0)
    ON CONFLICT (player_id, sport) DO NOTHING;

    SELECT elo_rating, peer_rating, rating_count
      INTO v_elo_old, v_peer_old, v_count
      FROM player_ratings
     WHERE player_id = rec.player_id AND sport = v_sport;

    IF rec.team_side = 'home' THEN
      v_E := v_E_home;
      IF    v_final_winner = 'home' THEN v_S := 1.0;
      ELSIF v_final_winner = 'away' THEN v_S := 0.0;
      ELSE                               v_S := 0.5;
      END IF;
    ELSE
      v_E := v_E_away;
      IF    v_final_winner = 'away' THEN v_S := 1.0;
      ELSIF v_final_winner = 'home' THEN v_S := 0.0;
      ELSE                               v_S := 0.5;
      END IF;
    END IF;

    v_elo_new := GREATEST(1.0, LEAST(10.0, v_elo_old + v_K * (v_S - v_E)));

    -- Per-player blend weight from reviews RECEIVED in this sport
    v_w_peer   := LEAST(w_peer_cap, v_count::NUMERIC / (v_count::NUMERIC + w_half));
    v_combined := GREATEST(1.0, LEAST(10.0, (1.0 - v_w_peer) * v_elo_new + v_w_peer * v_peer_old));

    UPDATE player_ratings
       SET elo_rating    = v_elo_new,
           rating        = v_combined,
           elo_applied   = TRUE,
           total_matches = total_matches + 1,
           wins          = wins + CASE WHEN v_S = 1.0 THEN 1 ELSE 0 END
     WHERE player_id = rec.player_id AND sport = v_sport;
  END LOOP;

  NEW.elo_applied := TRUE;
  RETURN NEW;
END;
$$;


-- ============================================================
-- 3. Recompute every stored combined rating under the new weight
--    (peer/elo/counts are untouched — only the blend changes)
-- ============================================================

UPDATE player_ratings
   SET rating = GREATEST(1.0, LEAST(10.0,
         (1.0 - LEAST(0.6, rating_count::NUMERIC / (rating_count::NUMERIC + 4.0))) * elo_rating
       +        LEAST(0.6, rating_count::NUMERIC / (rating_count::NUMERIC + 4.0))  * peer_rating))
 WHERE elo_applied = TRUE;

UPDATE player_ratings
   SET rating = peer_rating
 WHERE elo_applied = FALSE;


-- #####################################################################
-- #   8/13  review_deadline.sql
-- #  enforce_review_deadline — reviews close 7 days after kickoff
-- #####################################################################

-- ============================================================
-- Review deadline: 7-day submission window
-- Run in Supabase SQL Editor
--
-- Reviews can only be submitted (or corrected) within 7 days of
-- the match's scheduled start. After that, late reviews are
-- rejected at the database level.
--
-- No recalculation is needed for "missing" reviews: ratings are
-- updated incrementally per review, and the combined-rating blend
-- weight is based on reviews actually RECEIVED
-- (rating_weight_by_reviews.sql), so a review that never arrives
-- simply leaves more weight on Elo. Closing the window just stops
-- stale reviews from nudging long-settled ratings.
--
-- The app hides the rating UI past the deadline; this trigger is
-- the authoritative backstop.
-- ============================================================

CREATE OR REPLACE FUNCTION enforce_review_deadline()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_scheduled TIMESTAMPTZ;
  review_window CONSTANT INTERVAL := INTERVAL '7 days';
BEGIN
  SELECT scheduled_at INTO v_scheduled
    FROM matches WHERE id = NEW.match_id;

  IF v_scheduled IS NULL THEN
    RAISE EXCEPTION 'match % not found', NEW.match_id;
  END IF;

  IF NOW() > v_scheduled + review_window THEN
    RAISE EXCEPTION 'review window closed: reviews must be submitted within 7 days of the match';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_review_deadline ON match_ratings;
CREATE TRIGGER enforce_review_deadline
  BEFORE INSERT OR UPDATE ON match_ratings
  FOR EACH ROW
  EXECUTE FUNCTION enforce_review_deadline();


-- #####################################################################
-- #   9/13  auto_resolve_results.sql
-- #  disputed_at, stamp_disputed_at, nightly auto_resolve_stale_results
-- #####################################################################

-- ============================================================
-- Auto-resolve stale match results
-- Run in Supabase SQL Editor
--
-- Rules:
--   • Team B ignores Team A's submission for 7 days
--     → confirm with Team A's original score
--   • Team A ignores Team B's counter for 7 days
--     → confirm with Team B's counter score
--
-- In both cases a plain UPDATE to status='confirmed' is enough —
-- the existing update_elo_rating trigger fires and picks the
-- correct winner (original or counter) automatically.
-- ============================================================


-- ============================================================
-- 1. Track when a result entered 'disputed' state
-- ============================================================

ALTER TABLE match_results
  ADD COLUMN IF NOT EXISTS disputed_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION stamp_disputed_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'disputed' AND (OLD.status IS DISTINCT FROM 'disputed') THEN
    NEW.disputed_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stamp_disputed_at ON match_results;
CREATE TRIGGER stamp_disputed_at
  BEFORE UPDATE ON match_results
  FOR EACH ROW
  EXECUTE FUNCTION stamp_disputed_at();


-- ============================================================
-- 2. Auto-resolve function (runs daily)
-- ============================================================

CREATE OR REPLACE FUNCTION auto_resolve_stale_results()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  -- Team B ignored Team A's initial submission → confirm Team A's result
  UPDATE match_results
     SET status = 'confirmed'
   WHERE status = 'submitted'
     AND created_at < NOW() - INTERVAL '7 days'
     AND EXISTS (
           SELECT 1 FROM matches m
            WHERE m.id = match_results.match_id
              AND m.status != 'cancelled'
         );

  -- Team A ignored Team B's counter → confirm Team B's counter
  UPDATE match_results
     SET status = 'confirmed'
   WHERE status = 'disputed'
     AND disputed_at < NOW() - INTERVAL '7 days'
     AND EXISTS (
           SELECT 1 FROM matches m
            WHERE m.id = match_results.match_id
              AND m.status != 'cancelled'
         );
END;
$$;


-- ============================================================
-- 3. Schedule daily at 02:00 UTC
-- ============================================================

DO $$ BEGIN
  PERFORM cron.unschedule('auto-resolve-stale-results');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT cron.schedule(
  'auto-resolve-stale-results',
  '0 2 * * *',
  'SELECT auto_resolve_stale_results()'
);


-- #####################################################################
-- #  10/13  match_completion_notifications.sql
-- #  notify_match_completion + per-match scheduling, unschedule_on_cancel
-- #####################################################################

-- ============================================================
-- Match Completion Notifications
-- Run this in Supabase SQL Editor
--
-- Requires pg_cron:
--   Dashboard → Database → Extensions → pg_cron → Enable
-- ============================================================


-- ============================================================
-- 1. notify_match_completion
--    Sends a 'match_completed' notification to every confirmed
--    participant, marks the match so it won't fire again, then
--    self-unschedules its own cron job.
-- ============================================================

CREATE OR REPLACE FUNCTION notify_match_completion(p_match_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_title           TEXT;
  v_sport           TEXT;
  v_already_sent    BOOLEAN;
  v_pid             UUID;
BEGIN
  SELECT title, sport, rating_notifications_sent
  INTO v_title, v_sport, v_already_sent
  FROM matches WHERE id = p_match_id;

  -- Guard: don't double-send
  IF v_already_sent THEN RETURN; END IF;

  FOR v_pid IN
    SELECT player_id FROM match_participants
    WHERE match_id = p_match_id AND status = 'confirmed'
  LOOP
    INSERT INTO notifications (user_id, type, title, body, data, read)
    VALUES (
      v_pid,
      'match_completed',
      'Match finished!',
      'Rate your opponents and report the result for ' || v_title,
      jsonb_build_object('match_id', p_match_id, 'sport', v_sport),
      FALSE
    );
  END LOOP;

  UPDATE matches SET rating_notifications_sent = TRUE WHERE id = p_match_id;

  -- Self-cleanup: remove the one-time cron job
  BEGIN
    PERFORM cron.unschedule('notify-match-' || p_match_id::text);
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END;
$$;


-- ============================================================
-- 2. schedule_match_completion_notification  (trigger function)
--    Called on every match INSERT. Schedules a one-time pg_cron
--    job to fire at scheduled_at + duration_minutes (UTC).
--    Jobs whose end time is already in the past are skipped.
-- ============================================================

CREATE OR REPLACE FUNCTION schedule_match_completion_notification()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_end_time  TIMESTAMPTZ;
  v_job_name  TEXT;
  v_cron_expr TEXT;
BEGIN
  v_end_time := NEW.scheduled_at + (NEW.duration_minutes || ' minutes')::INTERVAL;

  IF v_end_time <= NOW() THEN
    RETURN NEW;
  END IF;

  v_job_name := 'notify-match-' || NEW.id::text;

  -- Build a cron expression from the UTC end timestamp
  -- Format: "minute hour day month *"  → fires once then repeats yearly,
  -- but notify_match_completion self-unschedules on first run.
  v_cron_expr :=
    EXTRACT(MINUTE FROM v_end_time AT TIME ZONE 'UTC')::INT::TEXT || ' ' ||
    EXTRACT(HOUR   FROM v_end_time AT TIME ZONE 'UTC')::INT::TEXT || ' ' ||
    EXTRACT(DAY    FROM v_end_time AT TIME ZONE 'UTC')::INT::TEXT || ' ' ||
    EXTRACT(MONTH  FROM v_end_time AT TIME ZONE 'UTC')::INT::TEXT || ' *';

  PERFORM cron.schedule(
    v_job_name,
    v_cron_expr,
    format('SELECT notify_match_completion(%L::uuid)', NEW.id)
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS schedule_match_notification ON matches;
CREATE TRIGGER schedule_match_notification
  AFTER INSERT ON matches
  FOR EACH ROW
  EXECUTE FUNCTION schedule_match_completion_notification();


-- ============================================================
-- 3. unschedule_match_notification  (trigger function)
--    When a match is cancelled, removes the pending cron job
--    so the notification is never sent.
-- ============================================================

CREATE OR REPLACE FUNCTION unschedule_match_notification()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  BEGIN
    PERFORM cron.unschedule('notify-match-' || NEW.id::text);
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS unschedule_on_cancel ON matches;
CREATE TRIGGER unschedule_on_cancel
  AFTER UPDATE ON matches
  FOR EACH ROW
  WHEN (NEW.status = 'cancelled' AND OLD.status != 'cancelled')
  EXECUTE FUNCTION unschedule_match_notification();


-- #####################################################################
-- #  11/13  match_confirmation.sql
-- #  confirmation_sent_at, send_match_confirmation_check, handle_match_completion, nightly cleanup. Supersedes the scheduling trigger above
-- #####################################################################

-- ============================================================
-- Match Confirmation Flow
-- Run this in Supabase SQL Editor AFTER match_completion_notifications.sql
-- ============================================================


-- ============================================================
-- 1. Add confirmation_sent_at to matches
--    Tracks when the creator was asked "did it happen?"
-- ============================================================

ALTER TABLE matches
  ADD COLUMN IF NOT EXISTS confirmation_sent_at TIMESTAMPTZ;


-- ============================================================
-- 2. send_match_confirmation_check
--    Sends a 'match_happened_check' notification to the match
--    creator when the match ended without filling up.
--    Sets confirmation_sent_at so the cleanup job can track
--    the 7-day response window.
-- ============================================================

CREATE OR REPLACE FUNCTION send_match_confirmation_check(p_match_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_creator_id UUID;
  v_title      TEXT;
  v_sport      TEXT;
BEGIN
  SELECT creator_id, title, sport
  INTO v_creator_id, v_title, v_sport
  FROM matches WHERE id = p_match_id;

  INSERT INTO notifications (user_id, type, title, body, data, read)
  VALUES (
    v_creator_id,
    'match_happened_check',
    'Did your match happen?',
    v_title || ' was scheduled — did it actually take place?',
    jsonb_build_object('match_id', p_match_id, 'sport', v_sport),
    FALSE
  );

  UPDATE matches SET confirmation_sent_at = NOW() WHERE id = p_match_id;

  -- Self-cleanup
  BEGIN
    PERFORM cron.unschedule('notify-match-' || p_match_id::text);
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END;
$$;


-- ============================================================
-- 3. handle_match_completion
--    Entry point called by the per-match cron job.
--    Branches based on match status at the time it fires:
--      - cancelled              → no-op, remove job
--      - open (never filled up) → ask creator if it happened
--      - full / in_progress     → notify all participants
-- ============================================================

CREATE OR REPLACE FUNCTION handle_match_completion(p_match_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_status TEXT;
BEGIN
  SELECT status INTO v_status FROM matches WHERE id = p_match_id;

  IF v_status = 'cancelled' THEN
    BEGIN
      PERFORM cron.unschedule('notify-match-' || p_match_id::text);
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    RETURN;
  END IF;

  IF v_status = 'open' THEN
    PERFORM send_match_confirmation_check(p_match_id);
  ELSE
    -- full, in_progress, completed
    PERFORM notify_match_completion(p_match_id);
  END IF;
END;
$$;


-- ============================================================
-- 4. UPDATE schedule_match_completion_notification trigger
--    Now schedules handle_match_completion (not notify directly)
--    so the branch happens at fire time with the real status.
-- ============================================================

CREATE OR REPLACE FUNCTION schedule_match_completion_notification()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_end_time  TIMESTAMPTZ;
  v_job_name  TEXT;
  v_cron_expr TEXT;
BEGIN
  v_end_time := NEW.scheduled_at + (NEW.duration_minutes || ' minutes')::INTERVAL;

  IF v_end_time <= NOW() THEN
    RETURN NEW;
  END IF;

  v_job_name := 'notify-match-' || NEW.id::text;

  v_cron_expr :=
    EXTRACT(MINUTE FROM v_end_time AT TIME ZONE 'UTC')::INT::TEXT || ' ' ||
    EXTRACT(HOUR   FROM v_end_time AT TIME ZONE 'UTC')::INT::TEXT || ' ' ||
    EXTRACT(DAY    FROM v_end_time AT TIME ZONE 'UTC')::INT::TEXT || ' ' ||
    EXTRACT(MONTH  FROM v_end_time AT TIME ZONE 'UTC')::INT::TEXT || ' *';

  PERFORM cron.schedule(
    v_job_name,
    v_cron_expr,
    format('SELECT handle_match_completion(%L::uuid)', NEW.id)
  );

  RETURN NEW;
END;
$$;

-- Trigger already exists — recreating picks up the updated function body.
DROP TRIGGER IF EXISTS schedule_match_notification ON matches;
CREATE TRIGGER schedule_match_notification
  AFTER INSERT ON matches
  FOR EACH ROW
  EXECUTE FUNCTION schedule_match_completion_notification();


-- ============================================================
-- 5. auto_cleanup_unconfirmed_matches  (daily cron)
--    Cancels matches where the creator never responded within
--    7 days of receiving the "did it happen?" notification.
-- ============================================================

CREATE OR REPLACE FUNCTION auto_cleanup_unconfirmed_matches()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE matches
  SET status = 'cancelled'
  WHERE status = 'open'
    AND confirmation_sent_at IS NOT NULL
    AND confirmation_sent_at + INTERVAL '7 days' < NOW();
END;
$$;

-- Schedule daily at midnight UTC
SELECT cron.schedule(
  'cleanup-unconfirmed-matches',
  '0 0 * * *',
  'SELECT auto_cleanup_unconfirmed_matches()'
);


-- #####################################################################
-- #  12/13  migrations/0002_realtime_publication.sql
-- #  Adds the four subscribed tables to the supabase_realtime publication (MD-36)
-- #####################################################################

-- =====================================================================
--  0002_realtime_publication.sql  (MD-36)
-- =====================================================================
--
--  Adds every table the app subscribes to into the supabase_realtime
--  publication. Until now this was toggled by hand in the dashboard, and
--  only match_results had been switched on -- so the Realtime server
--  rejected the other channels with "Unable to subscribe to changes with
--  given parameters", and no live update worked except match results.
--
--  Each table here must match a postgres_changes subscription in
--  shared/services/realtimeService.ts:
--
--    matches             subscribeToMatch        UPDATE  id=eq.<match>
--    match_participants  subscribeToMatch        *       match_id=eq.<match>
--    notifications       subscribeToNotifications INSERT user_id=eq.<user>
--    match_results       subscribeToMatchResult  INSERT/UPDATE match_id=eq.<match>
--
--  Realtime cannot filter DELETE events, so a participant leaving does not
--  reach subscribeToMatch through match_participants. It does arrive through
--  matches: update_match_player_count rewrites current_players on DELETE,
--  which is an UPDATE on the subscribed match row.
--
--  Realtime still applies RLS: a subscriber only receives rows its SELECT
--  policy allows, so adding notifications here does not leak anyone's rows.
--
--  Safe to re-run, and safe on a project holding real data: it only adds
--  tables that are missing from the publication and changes no data.
-- =====================================================================

DO $$
DECLARE
  t TEXT;
BEGIN
  -- Supabase creates the publication on every project; this covers a
  -- self-hosted or reset one where it is missing.
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;

  FOREACH t IN ARRAY ARRAY['matches', 'match_participants', 'notifications', 'match_results']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      RAISE NOTICE 'added public.% to supabase_realtime', t;
    END IF;
  END LOOP;
END $$;

-- Verify: should list all four tables.
--   SELECT tablename FROM pg_publication_tables
--   WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
--   ORDER BY tablename;


-- #####################################################################
-- #  13/13  migrations/0003_bookings_update_policy.sql
-- #  Venue owners can update the status of bookings at their own venue (MD-38)
-- #####################################################################

-- =====================================================================
--  0003_bookings_update_policy.sql  (MD-38)
-- =====================================================================
--
--  Lets a venue owner confirm or decline bookings at their own venue.
--
--  bookings had RLS enabled with only a SELECT policy, so the dashboard's
--  UPDATE matched zero rows. Postgres does not treat that as an error, so
--  the app reported success while nothing changed.
--
--  RLS decides which ROWS may be updated, not which COLUMNS. On its own the
--  policy would also let an owner rewrite booked_by, the times or the notes
--  of a booking, so UPDATE is additionally narrowed to the status column.
--  If a later feature needs to edit another column, extend the GRANT below.
--
--  service_role is untouched, so the seeder still has full access.
--
--  Safe to re-run, and safe on a project holding real data: it changes
--  permissions only, no rows.
-- =====================================================================

BEGIN;

DROP POLICY IF EXISTS "Venue owners can update their bookings" ON public.bookings;
CREATE POLICY "Venue owners can update their bookings" ON public.bookings
  FOR UPDATE TO authenticated
  USING (
    venue_id IN (SELECT id FROM public.venues WHERE owner_id = auth.uid())
  )
  WITH CHECK (
    venue_id IN (SELECT id FROM public.venues WHERE owner_id = auth.uid())
  );

REVOKE UPDATE ON public.bookings FROM anon, authenticated;
GRANT UPDATE (status) ON public.bookings TO authenticated;

COMMIT;

-- Verify the policy: should return one row, cmd = UPDATE.
--   SELECT policyname, cmd, roles FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'bookings' AND cmd = 'UPDATE';
--
-- Verify the grant: should return exactly one row, status.
--   SELECT column_name FROM information_schema.column_privileges
--   WHERE table_schema = 'public' AND table_name = 'bookings'
--     AND grantee = 'authenticated' AND privilege_type = 'UPDATE';


-- =====================================================================
--  End of generated schema. 13 files, 2109 source lines.
-- =====================================================================
