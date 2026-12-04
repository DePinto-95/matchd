/**
 * The seed registry.
 *
 * The seeder shares a project with data that must survive teardown, so
 * "delete everything" is not available. Every root row the seeder creates is
 * recorded in the seed_registry table (supabase/seed_registry.sql) and
 * teardown deletes exactly those.
 *
 * It lives in the database rather than in a local JSON file on purpose: a
 * later session, on any machine, can remove the data with nothing but the
 * service_role key. Losing this repo must not mean losing the ability to
 * clean up.
 *
 * Only three kinds are delete roots -- auth_user, match, venue. Everything
 * else in the schema cascades from one of them. See the header comment in
 * supabase/seed_registry.sql for the cascade map and why matches need their
 * own root.
 */

import { assertOk, SeedError } from './db.mjs';

export const REGISTRY_TABLE = 'seed_registry';

/** PostgREST caps a response at 1000 rows by default, so reads are paged. */
const PAGE = 1000;

/**
 * Is the registry table present? Distinguishes "schema not applied" from
 * "applied but empty", which are very different states to report.
 */
export async function registryExists(supabase) {
  const { error } = await supabase.from(REGISTRY_TABLE).select('id', { head: true, count: 'exact' });
  if (!error) return true;
  // 42P01 undefined_table. PostgREST also 404s on an unknown relation.
  if (error.code === '42P01' || /does not exist|not find the table/i.test(error.message)) {
    return false;
  }
  throw new SeedError(`could not probe ${REGISTRY_TABLE}: ${error.message}`);
}

/** Record a batch of refs under one kind. */
export async function register(supabase, kind, refs) {
  const rows = refs.filter(Boolean).map((ref) => ({ kind, ref: String(ref) }));
  if (rows.length === 0) return 0;
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from(REGISTRY_TABLE).insert(rows.slice(i, i + 500));
    assertOk(error, { op: 'insert', table: REGISTRY_TABLE, chunk: i / 500 });
  }
  return rows.length;
}

/**
 * A buffered registrar, for phases that create rows one at a time.
 *
 * The 158 auth users are created by individual Admin API calls over one to
 * three minutes -- the likeliest place for the seeder to die. Registering
 * only at the end of the phase would leave every user created so far with no
 * record of its existence. Registering each one individually would double the
 * request count for the slowest phase. Flushing every 25 bounds the loss to
 * 25 rows, which `--sweep` can mop up by email domain.
 */
export function makeRegistrar(supabase, kind, { flushAt = 25 } = {}) {
  let buffer = [];
  const flush = async () => {
    if (buffer.length === 0) return;
    const batch = buffer;
    buffer = [];
    await register(supabase, kind, batch);
  };
  return {
    async add(ref) {
      buffer.push(ref);
      if (buffer.length >= flushAt) await flush();
    },
    flush,
  };
}

/** Record one row carrying a JSON payload (baseline, foreign_match_state). */
export async function registerPayload(supabase, kind, ref, payload) {
  const { error } = await supabase
    .from(REGISTRY_TABLE)
    .insert([{ kind, ref: ref === null ? null : String(ref), payload }]);
  assertOk(error, { op: 'insert', table: REGISTRY_TABLE });
}

/** Every ref for a kind, paged. */
export async function getRefs(supabase, kind) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(REGISTRY_TABLE)
      .select('ref')
      .eq('kind', kind)
      .order('id')
      .range(from, from + PAGE - 1);
    assertOk(error, { op: 'select', table: REGISTRY_TABLE });
    out.push(...(data ?? []).map((r) => r.ref));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** Every {ref, payload} for a kind, paged. */
export async function getPayloads(supabase, kind) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(REGISTRY_TABLE)
      .select('ref, payload')
      .eq('kind', kind)
      .order('id')
      .range(from, from + PAGE - 1);
    assertOk(error, { op: 'select', table: REGISTRY_TABLE });
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** Row count per kind -- what `npm run seed:status` prints. */
export async function summary(supabase) {
  const kinds = ['auth_user', 'match', 'venue', 'avatar_path', 'baseline', 'foreign_match_state', 'cron_backup'];
  const out = {};
  for (const kind of kinds) {
    const { count, error } = await supabase
      .from(REGISTRY_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('kind', kind);
    assertOk(error, { op: 'count', table: REGISTRY_TABLE });
    out[kind] = count ?? 0;
  }
  return out;
}

/** Total registered rows -- the "is a seed present?" question. */
export async function registeredCount(supabase) {
  const { count, error } = await supabase
    .from(REGISTRY_TABLE)
    .select('*', { count: 'exact', head: true });
  assertOk(error, { op: 'count', table: REGISTRY_TABLE });
  return count ?? 0;
}

export async function deleteKind(supabase, kind) {
  const { error } = await supabase.from(REGISTRY_TABLE).delete().eq('kind', kind);
  assertOk(error, { op: 'delete', table: REGISTRY_TABLE });
}

/**
 * Empty the registry. Called only at the very end of a successful teardown:
 * while any seeded row might still exist, the registry is the only record of
 * what to remove, so clearing it early would strand data permanently.
 */
export async function clearRegistry(supabase) {
  const { error } = await supabase.from(REGISTRY_TABLE).delete().not('id', 'is', null);
  assertOk(error, { op: 'delete', table: REGISTRY_TABLE });
}
