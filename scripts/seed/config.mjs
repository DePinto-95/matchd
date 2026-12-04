/**
 * Env parsing, the safety gates, and the service-role Supabase client.
 *
 * The seeder holds a service_role key, which bypasses every RLS policy and
 * can delete every row in a project. Four gates run before the first write.
 */

import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * GATE 3 — the blocklist.
 *
 * This lives in version control on purpose. SEED_CONFIRM_PROJECT_REF (gate 2)
 * protects against a half-edited env file, but an env file can be edited to
 * anything; this array cannot be overridden by any flag or variable, so it is
 * the gate that actually protects the original project.
 *
 * A project ref is not a credential — it is embedded in every client bundle
 * and visible in the browser's network tab — so committing it is safe.
 *
 * Add a ref here the moment a project holds anything you would miss.
 */
export const FORBIDDEN_REFS = [
  'lcbucyanumouzwskrthe', // the original MatchD project
];

const URL_RE = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/;

class GateError extends Error {}

const fail = (gate, message) => {
  throw new GateError(`safety gate ${gate} failed\n\n  ${message}\n`);
};

/** Read one key out of a .env file without a dotenv dependency. */
const readEnvValue = (file, key) => {
  if (!existsSync(file)) return null;
  const line = readFileSync(file, 'utf8')
    .split('\n')
    .find((l) => l.trim().startsWith(`${key}=`));
  return line ? line.slice(line.indexOf('=') + 1).trim() : null;
};

const refOf = (url) => url?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? null;

/**
 * Runs gates 1–3 (synchronous, env-only) and returns the config plus a
 * service-role client. Gate 4 needs the network — see assertTarget().
 */
export function loadConfig() {
  const url = (process.env.SUPABASE_URL ?? '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();

  // ---- GATE 1: shape -------------------------------------------------
  if (!url || !key) {
    fail(1, 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set.\n' +
            '  They come from scripts/.env.seed.local, loaded via\n' +
            '  node --env-file=scripts/.env.seed.local — use `npm run seed`.');
  }

  const match = url.match(URL_RE);
  if (!match) {
    fail(1, `SUPABASE_URL is not a hosted Supabase project URL: ${url}\n` +
            '  Expected exactly https://<20-char-ref>.supabase.co');
  }
  const targetRef = match[1];

  if (key.length < 40) {
    fail(1, `SUPABASE_SERVICE_ROLE_KEY looks too short (${key.length} chars).`);
  }

  // ---- GATE 2: explicit opt-in ---------------------------------------
  const confirmed = (process.env.SEED_CONFIRM_PROJECT_REF ?? '').trim();
  if (!confirmed) {
    fail(2, `SEED_CONFIRM_PROJECT_REF is not set.\n` +
            `  Set it to the ref of the project you mean to seed: ${targetRef}`);
  }
  if (confirmed !== targetRef) {
    fail(2, `SEED_CONFIRM_PROJECT_REF ("${confirmed}") does not match the ref in\n` +
            `  SUPABASE_URL ("${targetRef}"). You are probably pointing at the wrong\n` +
            '  project, or pasted a new URL without updating the key.');
  }

  // ---- GATE 3: blocklist ---------------------------------------------
  if (FORBIDDEN_REFS.includes(targetRef)) {
    fail(3, `project "${targetRef}" is on the blocklist in scripts/seed/config.mjs.\n` +
            '  The seeder will never write to it. If this really is a throwaway\n' +
            '  project, remove it from FORBIDDEN_REFS deliberately, in a commit.');
  }

  // ---- soft check: where is the browser pointed? ----------------------
  const webRef = refOf(readEnvValue(join(ROOT, 'web', '.env.local'), 'NEXT_PUBLIC_SUPABASE_URL'));
  const warnings = [];
  if (webRef && webRef !== targetRef) {
    warnings.push(
      `web/.env.local points at ${webRef}, not ${targetRef} — you will not see this\n` +
      '  data in the browser until you run `npm run env:test` and restart `next dev`.'
    );
  }

  const supabase = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  return {
    url,
    targetRef,
    supabase,
    warnings,
    password: process.env.SEED_PASSWORD || 'Test1234!',
    emailDomain: (process.env.SEED_EMAIL_DOMAIN || 'seed.matchd.test').replace(/^@/, ''),
    /** The one address that really receives mail, for the password-reset flow. */
    realEmail: (process.env.SEED_REAL_EMAIL || '').trim().toLowerCase() || null,
  };
}

/**
 * GATE 4 — assertions against the live target. Cheap, and they fail in
 * second 1 rather than minute 3.
 */
export async function assertTarget(cfg, { allowNonEmpty }) {
  // Is the key really service_role? Only an admin key can list users.
  const { error: adminErr } = await cfg.supabase.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (adminErr) {
    fail(4, `the key cannot use the Admin API: ${adminErr.message}\n` +
            '  You almost certainly pasted the anon/publishable key. The seeder needs\n' +
            '  the service_role (secret) key from Settings -> API.');
  }

  // Is the avatars bucket there? Fails now rather than mid-upload.
  const { data: buckets, error: bucketErr } = await cfg.supabase.storage.listBuckets();
  if (bucketErr) {
    fail(4, `could not list storage buckets: ${bucketErr.message}`);
  }
  if (!buckets.some((b) => b.id === 'avatars')) {
    fail(4, 'the "avatars" storage bucket does not exist.\n' +
            '  schema_full.sql creates it — has it been applied to this project?');
  }

  // Is the project empty?
  const counts = {};
  for (const table of ['profiles', 'matches']) {
    const { count, error } = await cfg.supabase
      .from(table)
      .select('*', { count: 'exact', head: true });
    if (error) {
      fail(4, `could not count ${table}: ${error.message}\n` +
              '  Has schema_full.sql been applied to this project?');
    }
    counts[table] = count ?? 0;
  }

  const total = counts.profiles + counts.matches;
  if (total > 0 && !allowNonEmpty) {
    fail(4, `target project is not empty (${counts.profiles} profiles, ` +
            `${counts.matches} matches).\n` +
            '  Pass --reset to wipe and re-seed, or point at a fresh project.');
  }

  return counts;
}

export { GateError };
