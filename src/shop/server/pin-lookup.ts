import "server-only";
import { stateFromPin, tidyPlace } from "@/shop/lib/pin-lookup";
import { STATE_NAMES } from "@/shop/lib/india";
import { db, shopConfigured } from "./db";

/**
 * PIN code → city + state for checkout autofill.
 * - State: always known offline from the PIN prefix (src/shop/lib/pin-lookup.ts).
 * - City/district: from a postal API when PINCODE_LOOKUP_URL is set, e.g.
 *     https://api.postalpincode.in/pincode/{pin}
 *   cached in shop_pincode_cache for 30 days so each PIN is fetched at most once a month.
 * Without the variable the lookup is offline-only (state, no city).
 */
export const pinLookupUrl = () => (process.env.PINCODE_LOOKUP_URL ?? "").trim();

export type PinPlace = { city: string | null; state: string | null; source: "cache" | "api" | "offline" };

const CACHE_DAYS = 30;
const mem = new Map<string, { at: number; place: PinPlace }>();

const knownState = (s: string | null | undefined) => {
  const t = (s ?? "").trim().toLowerCase().replace(/&/g, "and");
  return STATE_NAMES.find((n) => n.toLowerCase() === t) ?? null;
};

export async function lookupPin(pin: string): Promise<PinPlace> {
  const offlineState = stateFromPin(pin);
  if (!offlineState) return { city: null, state: null, source: "offline" };
  const hit = mem.get(pin);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.place;

  const url = pinLookupUrl();
  if (!url || !shopConfigured()) return { city: null, state: offlineState, source: "offline" };

  const { data: cached } = await db().from("shop_pincode_cache").select("city, state, fetched_at").eq("pincode", pin).maybeSingle();
  if (cached && Date.now() - new Date(cached.fetched_at).getTime() < CACHE_DAYS * 86_400_000) {
    const place: PinPlace = { city: cached.city, state: knownState(cached.state) ?? offlineState, source: "cache" };
    mem.set(pin, { at: Date.now(), place });
    return place;
  }

  try {
    const res = await fetch(url.replace("{pin}", encodeURIComponent(pin)), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as unknown;
    const offices = (Array.isArray(body) ? (body[0] as { PostOffice?: unknown })?.PostOffice : null) as { District?: string; State?: string }[] | null;
    const first = Array.isArray(offices) ? offices.find((o) => o?.District) : null;
    const city = first?.District ? tidyPlace(first.District) || null : null;
    // Trust the API's state only when it is a real state name; otherwise keep the prefix answer.
    const state = knownState(first?.State) ?? offlineState;
    const place: PinPlace = { city, state, source: "api" };
    if (city) {
      await db().from("shop_pincode_cache").upsert({ pincode: pin, city, state, fetched_at: new Date().toISOString() }).then(() => {}, () => {});
    }
    mem.set(pin, { at: Date.now(), place });
    if (mem.size > 2000) mem.delete(mem.keys().next().value!);
    return place;
  } catch (e) {
    console.error("[shop] PIN lookup failed:", e instanceof Error ? e.message : e);
    return { city: cached?.city ?? null, state: offlineState, source: "offline" };
  }
}
