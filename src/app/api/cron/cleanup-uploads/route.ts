import { integrations, serverEnv } from "@/lib/env";
import { getSupabaseAdmin } from "@/lib/supabase";
import { authorised, json } from "@/lib/http";

/**
 * Housekeeping for quote uploads, run every hour by the Netlify scheduled function in
 * netlify/functions/cleanup-uploads.mts (or any cron service):
 *   curl -s https://www.3dprintmonk.com/api/cron/cleanup-uploads -H "Authorization: Bearer $CRON_SECRET"
 *
 * 1. Abandoned uploads (in pending/, never submitted) older than 24 h are deleted.
 *    Submitted files whose move into enquiries/ failed still point at pending/ and are kept.
 * 2. Every uploaded file, submitted or not, is deleted FILE_RETENTION_DAYS (default 7)
 *    after upload. The enquiry_files rows stay as a record of what was sent.
 */
export const dynamic = "force-dynamic";

type Bucket = ReturnType<NonNullable<ReturnType<typeof getSupabaseAdmin>>["storage"]["from"]>;

/** Files one folder level down, e.g. pending/<session>/<file> or enquiries/<REF>/<file>. */
async function filesIn(bucket: Bucket, root: string) {
  const { data: folders, error } = await bucket.list(root, { limit: 1000 });
  if (error) throw new Error(error.message);
  const out: { path: string; createdAt: number | null }[] = [];
  for (const folder of folders ?? []) {
    const { data: files } = await bucket.list(`${root}/${folder.name}`, { limit: 1000 });
    for (const f of files ?? []) if (f.id) out.push({ path: `${root}/${folder.name}/${f.name}`, createdAt: f.created_at ? new Date(f.created_at).getTime() : null });
  }
  return out;
}

export async function GET(request: Request) {
  if (!authorised(request.headers.get("authorization"), serverEnv.cronSecret)) return json({ error: "Unauthorised" }, 401);
  if (!integrations.database) return json({ error: "Database not configured" }, 503);

  const db = getSupabaseAdmin()!;
  const bucket = db.storage.from(serverEnv.quoteBucket);
  const cutoff = Date.now() - 24 * 60 * 60_000;
  const expiry = Date.now() - serverEnv.fileRetentionDays * 24 * 60 * 60_000;

  let pending, submitted;
  try {
    [pending, submitted] = await Promise.all([filesIn(bucket, "pending"), filesIn(bucket, "enquiries")]);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Could not list uploads" }, 500);
  }

  const expired = [...pending, ...submitted].filter((f) => f.createdAt !== null && f.createdAt < expiry).map((f) => f.path);
  const expiredSet = new Set(expired);

  // Abandoned: older than 24 h, not yet expired, and not linked to a saved enquiry.
  const candidates = pending.filter((f) => f.createdAt !== null && f.createdAt < cutoff && !expiredSet.has(f.path)).map((f) => f.path);
  let stale: string[] = [];
  if (candidates.length) {
    const { data: linked, error } = await db.from("enquiry_files").select("storage_path").in("storage_path", candidates);
    if (error) return json({ error: `Could not read enquiry_files: ${error.message} — nothing deleted.` }, 500);
    const keep = new Set((linked ?? []).map((l) => l.storage_path));
    stale = candidates.filter((p) => !keep.has(p));
  }

  const toRemove = [...stale, ...expired];
  for (let i = 0; i < toRemove.length; i += 500) {
    const { error } = await bucket.remove(toRemove.slice(i, i + 500));
    if (error) return json({ error: error.message }, 500);
  }
  return json({ removed: stale.length, expired: expired.length, retentionDays: serverEnv.fileRetentionDays });
}
