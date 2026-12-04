#!/usr/bin/env node
/**
 * Points web/ at the test project or the live one.
 *
 *   npm run env:test    →  copies web/.env.target-test.local → web/.env.local
 *   npm run env:live    →  copies web/.env.target-live.local → web/.env.local
 *
 * Both source files are git-ignored (web/.gitignore has a blanket .env*).
 *
 * They are deliberately NOT named .env.test.local / .env.production.local:
 * Next.js auto-loads those by NODE_ENV and would silently merge them into
 * whatever you are running. "target-*" means nothing to Next.
 *
 * Uses node:fs only — no shell constructs — so it behaves the same in
 * PowerShell, cmd and Git Bash.
 */

import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TARGETS = { test: 'test', live: 'live' };

const target = process.argv[2];

if (!TARGETS[target]) {
  console.error(`
Usage: node scripts/use-env.mjs <test|live>

  test   point web/ at the seeded test project
  live   point web/ at the original project
`);
  process.exit(1);
}

const src = join(ROOT, 'web', `.env.target-${target}.local`);
const dest = join(ROOT, 'web', '.env.local');

if (!existsSync(src)) {
  console.error(`
Missing ${relative(ROOT, src)}

Create it with that project's two values:

  NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
  NEXT_PUBLIC_SUPABASE_ANON_KEY=<that project's anon / publishable key>
`);
  process.exit(1);
}

copyFileSync(src, dest);

/** Pull the project ref out of a .env file's Supabase URL, for the confirmation line. */
const refOf = (file) => {
  const line = readFileSync(file, 'utf8')
    .split('\n')
    .find((l) => l.trim().startsWith('NEXT_PUBLIC_SUPABASE_URL='));
  return line?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '(unparseable URL)';
};

console.log(`
web/ now points at the ${target.toUpperCase()} project  (ref ${refOf(dest)})

  Restart the dev server — Next.js reads env at process start, so a running
  'next dev' will keep using the old project until you restart it.

  No need to log out. Supabase session cookies are named
  sb-<projectRef>-auth-token, so switching projects simply presents no
  session, proxy.ts bounces you to /auth/login, and the other project's
  cookie is still there intact when you switch back.
`);
