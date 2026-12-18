/**
 * Delivery estimates — the single source for the product page, checkout, the order record, the
 * order page and emails.
 *
 * Everything works on calendar dates in India time ("YYYY-MM-DD" strings), never on the server's
 * clock zone: Netlify runs in UTC, and mixing UTC arithmetic with IST formatting made the same
 * order show "26 Dec" on the product page and "25 Dec" at checkout.
 *
 *   estimate = today (IST) + processing days + print lead time + shipping days   (Sundays skipped)
 *   local PIN codes (Admin → Settings → Shipping → local prefixes) cap shipping at `localMaxDays`.
 */

export type DeliveryRules = { processingDays: number; localMaxDays: number };
export type DeliveryMethod = { minDays: number; maxDays: number };
export type DeliveryEstimate = { from: string; to: string };

const IST = "Asia/Kolkata";

/** Today's calendar date in India, as YYYY-MM-DD. */
export function todayInIndia(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Adds working days (Monday–Saturday) to a calendar date. */
export function addWorkingDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  let left = Math.max(0, Math.floor(days));
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0) left--;
  }
  return d.toISOString().slice(0, 10);
}

export function estimateDelivery(
  method: DeliveryMethod,
  rules: DeliveryRules,
  opts: { leadDays?: number; local?: boolean; now?: Date } = {},
): DeliveryEstimate {
  const prep = Math.max(0, rules.processingDays) + Math.max(0, opts.leadDays ?? 0);
  const maxTransit = opts.local ? Math.min(method.maxDays, rules.localMaxDays) : method.maxDays;
  const minTransit = Math.min(method.minDays, maxTransit);
  const today = todayInIndia(opts.now);
  return { from: addWorkingDays(today, prep + minTransit), to: addWorkingDays(today, prep + maxTransit) };
}

/** Accepts "YYYY-MM-DD" or a full ISO timestamp (older orders) and returns the calendar date. */
const calendarDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : todayInIndia(new Date(v)));

/** "Sat, 26 Dec" */
export function formatDeliveryDate(date: string, opts: { weekday?: boolean; longMonth?: boolean } = {}): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC", // the string is already an Indian calendar date
    weekday: opts.weekday === false ? undefined : "short",
    day: "numeric",
    month: opts.longMonth ? "long" : "short",
  }).format(new Date(`${calendarDate(date)}T12:00:00Z`));
}

/** "Sat, 26 Dec" when both ends are the same day, otherwise "Fri, 25 Dec – Wed, 30 Dec". */
export function formatDeliveryRange(from: string | null | undefined, to: string | null | undefined, opts: { weekday?: boolean; longMonth?: boolean } = {}): string | null {
  const end = to ?? from;
  if (!end) return null;
  const start = from ?? end;
  return calendarDate(start) === calendarDate(end) ? formatDeliveryDate(end, opts) : `${formatDeliveryDate(start, opts)} – ${formatDeliveryDate(end, opts)}`;
}
