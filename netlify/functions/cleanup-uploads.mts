/**
 * Netlify scheduled function: runs the upload cleanup every hour, so abandoned
 * uploads go after a day and every file is deleted FILE_RETENTION_DAYS (default 3)
 * after upload. It calls the site's own cleanup route with CRON_SECRET.
 * Netlify sets URL to the site's main address; CRON_SECRET must be set in Netlify.
 */
export default async function cleanupUploads() {
  const site = process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!site || !secret) {
    console.error("[cleanup-uploads] URL or CRON_SECRET is not set; skipping");
    return;
  }
  const res = await fetch(`${site.replace(/\/$/, "")}/api/cron/cleanup-uploads`, {
    headers: { Authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(25_000),
  }).catch((err: unknown) => {
    console.error("[cleanup-uploads] request failed:", err instanceof Error ? err.message : err);
    return null;
  });
  if (res) console.log(`[cleanup-uploads] ${res.status} ${(await res.text()).slice(0, 300)}`);
}

export const config = { schedule: "@hourly" };
