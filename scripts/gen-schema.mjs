#!/usr/bin/env node
/**
 * Generates supabase/schema_full.sql — a single-paste bootstrap for a FRESH
 * Supabase project.
 *
 * The apply order below is the one documented in supabase/README.md, which is
 * deliberately NOT filename order: running the folder top-to-bottom would
 * install older versions of update_player_rating and update_elo_rating over
 * the current ones. If you change the README's order, change APPLY_ORDER here
 * and re-run this script.
 *
 *   node scripts/gen-schema.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'supabase', 'schema_full.sql');

/** [file, one-line purpose] — mirrors the table in supabase/README.md. */
const APPLY_ORDER = [
  ['migrations/0000_baseline_schema.sql', 'Enums, 13 tables, RLS, storage, the participant-count trigger, adjust_match_player_count'],
  ['migrations/0001_constrain_enum_columns.sql', 'CHECK constraints mirroring shared/enums onto the five TEXT columns'],
  ['rating_migration.sql', 'match_results + RLS; elo_rating/peer_rating/elo_applied; first EMA rating logic'],
  ['rating_precision.sql', 'Widens the three rating columns to NUMERIC(5,3)'],
  ['rating_hardening.sql', 'Upward boost cap and rater-credibility weighting'],
  ['elo_trigger_fix.sql', 'Creates the update_elo_rating TRIGGER (the body is replaced by the next file)'],
  ['rating_weight_by_reviews.sql', 'AUTHORITATIVE update_player_rating and update_elo_rating bodies'],
  ['review_deadline.sql', 'enforce_review_deadline — reviews close 7 days after kickoff'],
  ['auto_resolve_results.sql', 'disputed_at, stamp_disputed_at, nightly auto_resolve_stale_results'],
  ['match_completion_notifications.sql', 'notify_match_completion + per-match scheduling, unschedule_on_cancel'],
  ['match_confirmation.sql', 'confirmation_sent_at, send_match_confirmation_check, handle_match_completion, nightly cleanup. Supersedes the scheduling trigger above'],
  ['migrations/0002_realtime_publication.sql', 'Adds the four subscribed tables to the supabase_realtime publication (MD-36)'],
  ['migrations/0003_bookings_update_policy.sql', 'Venue owners can update the status of bookings at their own venue (MD-38)'],
];

const BANNER = `-- =====================================================================
--  schema_full.sql  —  GENERATED FILE, DO NOT EDIT BY HAND
-- =====================================================================
--
--  Regenerate with:  node scripts/gen-schema.mjs
--
--  WHAT THIS IS
--  A concatenation of the ${APPLY_ORDER.length} SQL files in supabase/, in the order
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
${APPLY_ORDER.map(([f, why], i) => `--   ${String(i + 1).padStart(2)}. ${f}\n--       ${why}`).join('\n')}
-- =====================================================================

`;

const sep = (n, file, why) => `

-- #####################################################################
-- #  ${String(n).padStart(2)}/${APPLY_ORDER.length}  ${file}
-- #  ${why}
-- #####################################################################

`;

let out = BANNER;
let lines = 0;

for (const [i, [file, why]] of APPLY_ORDER.entries()) {
  const body = readFileSync(join(ROOT, 'supabase', file), 'utf8');
  out += sep(i + 1, file, why) + body.replace(/\s*$/, '') + '\n';
  lines += body.split('\n').length;
}

out += `

-- =====================================================================
--  End of generated schema. ${APPLY_ORDER.length} files, ${lines} source lines.
-- =====================================================================
`;

writeFileSync(OUT, out, 'utf8');
console.log(`Wrote ${OUT}`);
console.log(`  ${APPLY_ORDER.length} files, ${lines} source lines, ${out.split('\n').length} lines out.`);
