/** "Recently viewed" list kept on the shopper's own device (localStorage). Pure helpers, unit-tested. */

export const RECENT_KEY = "pm_recently_viewed";
export const RECENT_MAX = 12;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads a stored value safely: only unique product ids, newest first, at most RECENT_MAX. */
export function parseRecent(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return [...new Set(v.filter((x): x is string => typeof x === "string" && UUID.test(x)))].slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

/** Moves `id` to the front (newest first) and trims to RECENT_MAX. */
export function pushRecent(list: string[], id: string): string[] {
  if (!UUID.test(id)) return list.slice(0, RECENT_MAX);
  return [id, ...list.filter((x) => x !== id)].slice(0, RECENT_MAX);
}
