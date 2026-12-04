/**
 * Thin, loud wrappers over PostgREST and Storage.
 *
 * Every call funnels through assertOk(), which THROWS with the table, the
 * Postgres error code and the chunk index. MD-19's lesson applied to the
 * seeder: a swallowed error here produces data that looks fine and is wrong
 * in a way you find three screens later.
 */

/** Tables listed in the order teardown must delete them. */
export const ALL_TABLES = [
  'match_ratings',
  'match_results',
  'match_participants',
  'match_teams',
  'matches',
  'bookings',
  'venues',
  'squad_members',
  'squads',
  'friendships',
  'user_reports',
  'notifications',
  'player_ratings',
  'profiles',
];

export class SeedError extends Error {}

export function assertOk(error, context) {
  if (!error) return;
  const bits = [context.op, context.table && `table=${context.table}`];
  if (context.chunk !== undefined) bits.push(`chunk=${context.chunk}`);
  if (error.code) bits.push(`code=${error.code}`);
  const hint = [error.details, error.hint].filter(Boolean).join(' / ');
  throw new SeedError(
    `${bits.filter(Boolean).join('  ')}\n    ${error.message}${hint ? `\n    ${hint}` : ''}`
  );
}

export const chunked = (rows, size) => {
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
};

/**
 * Chunked insert. Each chunk is one transaction server-side, so chunk sizes
 * are tuned per table: smaller where a UNIQUE violation is plausible, so the
 * failure names a narrow range.
 */
export async function insertMany(supabase, table, rows, { chunk = 200, select = 'id' } = {}) {
  if (rows.length === 0) return [];
  const out = [];
  for (const [i, batch] of chunked(rows, chunk).entries()) {
    const q = supabase.from(table).insert(batch);
    const { data, error } = select ? await q.select(select) : await q;
    assertOk(error, { op: 'insert', table, chunk: i });
    if (data) out.push(...data);
  }
  return out;
}

/** UPDATE ... WHERE id IN (...). One statement per distinct patch. */
export async function updateIn(supabase, table, ids, patch) {
  if (ids.length === 0) return;
  for (const [i, batch] of chunked(ids, 200).entries()) {
    const { error } = await supabase.from(table).update(patch).in('id', batch);
    assertOk(error, { op: 'update', table, chunk: i });
  }
}

/** UPDATE ... WHERE <column> = value. */
export async function updateWhere(supabase, table, filters, patch) {
  let q = supabase.from(table).update(patch);
  for (const [col, val] of Object.entries(filters)) q = q.eq(col, val);
  const { error } = await q;
  assertOk(error, { op: 'update', table });
}

// There is deliberately NO deleteAll(). The seeder shares its project with
// data that must survive, so a "delete every row in this table" helper has no
// safe caller here -- every removal goes through deleteIn() with ids read out
// of seed_registry. Keeping the function out makes that structural rather
// than a rule in a comment.

/**
 * DELETE ... WHERE id IN (...), chunked.
 *
 * This is how teardown removes seeded rows from a project that also holds
 * rows to keep: never deleteAll, always an explicit id list out of
 * seed_registry. Chunked at 200 so a failure names a small range, and so the
 * URL stays well inside PostgREST's limit.
 */
export async function deleteIn(supabase, table, ids, { chunk = 200, onProgress } = {}) {
  if (ids.length === 0) return 0;
  let done = 0;
  for (const [i, batch] of chunked(ids, chunk).entries()) {
    const { error } = await supabase.from(table).delete().in('id', batch);
    assertOk(error, { op: 'delete', table, chunk: i });
    done += batch.length;
    onProgress?.(done, ids.length);
  }
  return done;
}

export async function countRows(supabase, table) {
  const { count, error } = await supabase.from(table).select('*', { count: 'exact', head: true });
  assertOk(error, { op: 'count', table });
  return count ?? 0;
}

export async function countAll(supabase, tables = ALL_TABLES) {
  const out = {};
  for (const t of tables) out[t] = await countRows(supabase, t);
  return out;
}

export async function rpc(supabase, fn, args = {}) {
  const { data, error } = await supabase.rpc(fn, args);
  assertOk(error, { op: `rpc ${fn}` });
  return data;
}

// ---------------------------------------------------------------------------
//  Concurrency + retry
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RETRYABLE = /429|50[0234]|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up/i;

/**
 * Run `fn` over `items` with at most `limit` in flight, retrying transient
 * failures. Auth Admin calls are server-side bcrypt hashes on a shared vCPU:
 * above ~8 concurrent you start collecting 504s, so the default is 5.
 */
export async function mapLimit(items, limit, fn, { onProgress, retries = 4 } = {}) {
  const results = new Array(items.length);
  let next = 0;
  let done = 0;

  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      for (let attempt = 0; ; attempt++) {
        try {
          results[i] = await fn(items[i], i);
          break;
        } catch (err) {
          const msg = String(err?.message ?? err);
          if (attempt >= retries || !RETRYABLE.test(msg)) throw err;
          await sleep(300 * 2 ** attempt);
        }
      }
      done++;
      if (onProgress && (done % 25 === 0 || done === items.length)) onProgress(done, items.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ---------------------------------------------------------------------------
//  Avatars
// ---------------------------------------------------------------------------

/**
 * A ~250-byte SVG avatar. Uploaded to the public `avatars` bucket as a real
 * object rather than stored as a data: URI, so that storageService's
 * list-then-remove path and its upsert re-upload both have something real to
 * work against — and so a ~350-byte string isn't duplicated across the ~1,500
 * nested profile objects the history feed carries (MD-18).
 */
export function avatarSvg(initials, hue) {
  const bg = `hsl(${hue} 55% 42%)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">` +
    `<rect width="64" height="64" rx="32" fill="${bg}"/>` +
    `<text x="32" y="41" font-family="Inter,Arial,sans-serif" font-size="26" font-weight="600" ` +
    `fill="#f0f0ff" text-anchor="middle">${initials}</text></svg>`;
}

export async function uploadAvatar(supabase, userId, svg) {
  const path = `${userId}/avatar.svg`;
  const { error } = await supabase.storage
    .from('avatars')
    .upload(path, svg, { contentType: 'image/svg+xml', upsert: true });
  assertOk(error, { op: 'storage.upload', table: `avatars/${path}` });
  const { data } = supabase.storage.from('avatars').getPublicUrl(path);
  return data.publicUrl;
}

/**
 * Remove avatar objects belonging to the given users only.
 *
 * NOT the whole bucket. The seeder shares its project with a real account
 * whose avatar lives in the same bucket, and storage objects have no foreign
 * key to anything -- nothing would ever bring a wrongly deleted one back.
 * Scoping by folder name is exact, because the folder name IS the user id.
 *
 * Listing each folder rather than trusting the recorded paths means this
 * still works if an upload happened after the registry row was written.
 */
export async function removeAvatarsForUsers(supabase, userIds, { onProgress } = {}) {
  let removed = 0;
  let done = 0;
  for (const userId of userIds) {
    const { data: files, error: listErr } = await supabase.storage
      .from('avatars')
      .list(userId, { limit: 100 });
    // A user who never got an avatar has no folder; that is not an error.
    assertOk(listErr, { op: 'storage.list', table: `avatars/${userId}` });
    const paths = (files ?? []).map((f) => `${userId}/${f.name}`);
    if (paths.length > 0) {
      const { error: rmErr } = await supabase.storage.from('avatars').remove(paths);
      assertOk(rmErr, { op: 'storage.remove', table: `avatars/${userId}` });
      removed += paths.length;
    }
    onProgress?.(++done, userIds.length);
  }
  return removed;
}
