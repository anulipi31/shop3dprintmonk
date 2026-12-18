import "server-only";
import { db } from "./db";

/** Admin analytics (Phase 6): one SQL call (shop_analytics) over a date range. */

export type Analytics = {
  funnel: { product_view: number; add_to_cart: number; checkout_start: number; order: number };
  orders: number;
  payment_mix: { method: string; orders: number }[];
  top_searches: { query: string; count: number; results: number | null }[];
  no_results: { query: string; count: number }[];
  cod_by_prefix: { key: string; shipped: number; refused: number }[];
  cod_by_state: { key: string; shipped: number; refused: number }[];
  colours: { value: string; units: number }[];
  sizes: { value: string; units: number }[];
  print_to_dispatch: { orders: number; avg_hours: number | null };
};

export async function getAnalytics(from: Date, to: Date): Promise<Analytics> {
  const { data, error } = await db().rpc("shop_analytics", { p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) throw new Error(error.message);
  return data as Analytics;
}

/** Cron: drop events older than the retention setting. */
export async function pruneEvents(days: number) {
  const { data, error } = await db().rpc("shop_events_prune", { p_days: days });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}
