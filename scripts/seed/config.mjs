/**
 * Env parsing, the safety gates, and the service-role Supabase client.
 *
 * The seeder holds a service_role key, which bypasses every RLS policy and
 * can delete every row in a project. Four gates run before the first write.
 *
 * The fixtures live in the SAME project the app normally uses, alongside data
 * that must survive teardown. That changes the safety model completely:
 *
 *   - gate 3 is an ALLOWLIST, not a blocklist. Exactly one project ref, named
 *     in version control, can ever be written to. The old blocklist protected
 *     this project by refusing it; now that it is the target, "refuse one
 *     project" is no longer enough -- it has to be "refuse all but one".
 *   - gate 4 can no longer demand an empty project. It demands an empty
 *     seed_registry instead: no seeded data already present. The distinction
 *     between "your rows" and "seeded rows" is the registry, so without it
 *     nothing can be safely removed later.
 *   - a baseline row count is recorded before any write, so teardown can
 *     prove afterwards that nothing of yours went missing.
 */

import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_TABLES, countAll } from './db.mjs';
import { registryExists, registeredCount, registerPayload } from './registry.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * GATE 3 -- the allowlist.
 *
 * The one and only project this seeder may write to. It lives in version
 * control on purpose: SEED_CONFIRM_PROJECT_REF (gate 2) protects against a
 * half-edited env file, but an env file can be edited to anything, whereas
 * this cannot be overridden by any flag or variable.
 *
 * A project ref is not a credential -- it is embedded in every client bundle
 * and visible in the browser's network tab -- so committing it is safe.
 *
 * Changing this line is the deliberate act of re-pointing the seeder, and it
 * shows up in a diff. Do not read it from the environment.
 */
export const SEED_TARGET_REF = 'lcbucyanumouzwskrthe';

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
 * Prove the key is a secret key before using it, rather than checking that it
 * is merely long.
 *
 * Supabase has two generations of keys. Legacy ones are JWTs carrying a `role`
 * claim, so the role can be read straight out of the token -- which catches
 * the single most common mistake, pasting the anon key, offline and by name
 * instead of as a confusing permission error three tables in. Current ones are
 * opaque `sb_secret_…` / `sb_publishable_…` strings, distinguishable by prefix.
 *
 * The role claim is read and may be printed; the key itself never is.
 */
function assertSecretKey(key) {
  const wrong = (what, where) =>
    fail(1, `SUPABASE_SERVICE_ROLE_KEY is ${what}.\n` +
            '  The seeder needs a SECRET key: it bypasses RLS, and four tables\n' +
            '  (player_ratings, squads, squad_members, bookings) have no INSERT\n' +
            `  policy at any role, so a public key cannot seed them.\n  ${where}`);

  const WHERE =
    'Dashboard -> Project Settings -> API Keys. Use `sb_secret_…` from the main\n' +
    '  tab, or `service_role` from the "Legacy API Keys" tab.';

  if (key.startsWith('sb_publishable_')) wrong('a publishable (client-side) key', WHERE);
  if (key.startsWith('sb_secret_')) return 'sb_secret';

  // Legacy JWT: header.payload.signature, base64url.
  const parts = key.split('.');
  if (parts.length === 3 && key.startsWith('eyJ')) {
    let role;
    try {
      role = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role;
    } catch {
      fail(1, 'SUPABASE_SERVICE_ROLE_KEY looks like a JWT but its payload could not\n' +
              '  be decoded. Re-copy it — it is probably truncated.');
    }
    if (role === 'service_role') return 'legacy_jwt';
    if (role === 'anon') wrong('the anon (public) key', WHERE);
    wrong(`a JWT whose role is "${role ?? '(none)'}", not service_role`, WHERE);
  }

  if (key === 'PASTE_SERVICE_ROLE_KEY' || /^PASTE_/.test(key)) {
    fail(1, 'SUPABASE_SERVICE_ROLE_KEY is still the placeholder.\n  ' + WHERE);
  }

  fail(1, `SUPABASE_SERVICE_ROLE_KEY is not a recognised Supabase key format.\n` +
          '  Expected `sb_secret_…`, or a legacy service_role JWT starting `eyJ`.\n  ' + WHERE);
}

/**
 * Runs gates 1-3 (synchronous, env-only) and returns the config plus a
 * service-role client. Gate 4 needs the network -- see assertTarget().
 */
export function loadConfig() {
  const url = (process.env.SUPABASE_URL ?? '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();

  // ---- GATE 1: shape -------------------------------------------------
  if (!url || !key) {
    fail(1, 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set.\n' +
            '  They come from scripts/.env.seed.local, loaded via\n' +
            '  node --env-file=scripts/.env.seed.local -- use `npm run seed`.');
  }

  const match = url.match(URL_RE);
  if (!match) {
    fail(1, `SUPABASE_URL is not a hosted Supabase project URL: ${url}\n` +
            '  Expected exactly https://<20-char-ref>.supabase.co');
  }
  const targetRef = match[1];

  assertSecretKey(key);

  // ---- GATE 2: explicit opt-in ---------------------------------------
  const confirmed = (process.env.SEED_CONFIRM_PROJECT_REF ?? '').trim();
  if (!confirmed) {
    fail(2, 'SEED_CONFIRM_PROJECT_REF is not set.\n' +
            `  Set it to the ref of the project you mean to seed: ${targetRef}`);
  }
  if (confirmed !== targetRef) {
    fail(2, `SEED_CONFIRM_PROJECT_REF ("${confirmed}") does not match the ref in\n` +
            `  SUPABASE_URL ("${targetRef}"). You are probably pointing at the wrong\n` +
            '  project, or pasted a new URL without updating the key.');
  }

  // ---- GATE 3: allowlist ---------------------------------------------
  if (targetRef !== SEED_TARGET_REF) {
    fail(3, `project "${targetRef}" is not the seed target.\n` +
            `  scripts/seed/config.mjs allows exactly one: "${SEED_TARGET_REF}".\n` +
            '  This seeder shares a project with data worth keeping and removes\n' +
            '  rows by id from seed_registry, so it must never be aimed somewhere\n' +
            '  else by an env-file edit. To re-point it, change SEED_TARGET_REF\n' +
            '  deliberately, in a commit.');
  }

  // ---- soft check: where is the browser pointed? ----------------------
  const webRef = refOf(readEnvValue(join(ROOT, 'web', '.env.local'), 'NEXT_PUBLIC_SUPABASE_URL'));
  const warnings = [];
  if (webRef && webRef !== targetRef) {
    warnings.push(
      `web/.env.local points at ${webRef}, not ${targetRef} -- you will not see\n` +
      '  this data in the browser. Point NEXT_PUBLIC_SUPABASE_URL at the target\n' +
      '  and restart `next dev`.'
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
 * GATE 4 -- assertions against the live target. Cheap, and they fail in
 * second 1 rather than minute 3.
 *
 * `expectExistingSeed` is true for --reset and --teardown-only: those are the
 * only modes where finding seeded data already present is correct.
 */
export async function assertTarget(cfg, { expectExistingSeed }) {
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
    fail(4, 'the "avatars" storage bucket does not exist in this project.');
  }

  // The registry is what makes the data removable. Without it, seeding would
  // mix fixtures into real data with no way to tell them apart afterwards.
  if (!(await registryExists(cfg.supabase))) {
    fail(4, 'the seed_registry table does not exist.\n' +
            '  Apply supabase/seed_registry.sql to this project first. Without it\n' +
            '  the seeder cannot record what it created, which means the data\n' +
            '  could never be removed again without guesswork.');
  }

  const registered = await registeredCount(cfg.supabase);

  if (registered > 0 && !expectExistingSeed) {
    fail(4, `seeded data is already present (${registered} registry rows).\n` +
            '  Run `npm run seed:down` to remove it, or `npm run seed -- --reset`\n' +
            '  to replace it. Seeding twice would double every fixture and leave\n' +
            '  two generations of rows that only differ by timestamp.');
  }

  if (registered === 0 && expectExistingSeed) {
    // Not fatal: --reset on a clean project is simply a seed.
    cfg.warnings.push('no seeded data found to remove -- proceeding as a plain seed.');
  }

  // Row counts BEFORE any write, so teardown can prove nothing of yours was
  // lost. Recorded in the database, not in memory: teardown usually runs in a
  // different process, often days later.
  const baseline = await countAll(cfg.supabase, ALL_TABLES);

  return { registered, baseline };
}

/** Store the pre-seed row counts for teardown to check against. */
export async function saveBaseline(cfg, baseline) {
  await registerPayload(cfg.supabase, 'baseline', null, {
    counts: baseline,
    taken_at: new Date().toISOString(),
  });
}

export { GateError };
