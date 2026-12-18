import type { OrderStatus } from "./order-status";

/**
 * Production queue (Phase 6). Orders that are being made move through five stages. The order
 * status follows the stage, so customers see "Printing" / "Ready for shipment" as before:
 *   To print → Processing · Printing, Finishing, QC → Printing · Packed → Ready for shipment.
 */
export const STAGES = ["to_print", "printing", "finishing", "qc", "packed"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = { to_print: "To print", printing: "Printing", finishing: "Finishing", qc: "QC", packed: "Packed" };

export const PRIORITIES = ["normal", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2 };

/** Statuses shown on the board. */
export const BOARD_STATUSES: OrderStatus[] = ["payment_confirmed", "processing", "printing", "ready_for_shipment"];

/** The stage an order is in: the saved stage when it still matches the status, otherwise derived from the status. */
export function stageOf(status: OrderStatus, saved: string | null | undefined): Stage {
  const s = STAGES.includes(saved as Stage) ? (saved as Stage) : null;
  if (status === "printing") return s === "finishing" || s === "qc" || s === "printing" ? s : "printing";
  if (status === "ready_for_shipment") return "packed";
  return "to_print";
}

/** Order status for a stage. */
export function statusForStage(stage: Stage): OrderStatus {
  return stage === "to_print" ? "processing" : stage === "packed" ? "ready_for_shipment" : "printing";
}

/** Stage to save when the status changes elsewhere (order page buttons, courier sync). */
export function stageForStatus(next: OrderStatus, current: string | null | undefined): Stage | null {
  if (!BOARD_STATUSES.includes(next)) return null;
  return stageOf(next, current);
}

export const nextStage = (s: Stage): Stage | null => STAGES[STAGES.indexOf(s) + 1] ?? null;
export const prevStage = (s: Stage): Stage | null => STAGES[STAGES.indexOf(s) - 1] ?? null;

/** Due date: the one the team set, otherwise the order date plus the processing days (working days). */
export function dueDate(createdAtIso: string, processingDays: number, override: string | null | undefined, addWorkingDays: (d: string, n: number) => string, todayInIndia: (d: Date) => string): string {
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) return override;
  return addWorkingDays(todayInIndia(new Date(createdAtIso)), Math.max(0, processingDays));
}

export type DueFilter = "overdue" | "today" | "week" | "";
export function matchesDue(due: string, today: string, f: DueFilter): boolean {
  if (!f) return true;
  if (f === "overdue") return due < today;
  if (f === "today") return due <= today;
  const week = new Date(`${today}T00:00:00Z`);
  week.setUTCDate(week.getUTCDate() + 7);
  return due <= week.toISOString().slice(0, 10);
}

/** Board order: urgent first, then earliest due date, then oldest order. */
export function boardSort<T extends { priority: Priority; dueOn: string; createdAt: string }>(a: T, b: T): number {
  return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.dueOn.localeCompare(b.dueOn) || a.createdAt.localeCompare(b.createdAt);
}

/** Personalisation lines to print in large type: "Name: Asha", ticked options as their label. */
export function personalisationLines(customization: Record<string, unknown> | null | undefined, labels: Record<string, string> = {}): string[] {
  return Object.entries(customization ?? {})
    .filter(([k, v]) => !k.startsWith("_") && v !== false && v !== null && v !== "" && v !== undefined)
    .map(([k, v]) => {
      const label = labels[k] ?? k.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
      return v === true ? label : `${label}: ${String(v).slice(0, 300)}`;
    });
}

/** Colour of a variant: its options (Colour / Color), else the filament colour. */
export function colourOf(options: Record<string, unknown> | null | undefined, filamentColour?: string | null): string | null {
  const o = options ?? {};
  const v = o.Colour ?? o.Color ?? o.colour ?? o.color ?? filamentColour ?? null;
  return v ? String(v) : null;
}

/** Spool is low when at or under its threshold. */
export const spoolIsLow = (s: { weight_left_g: number; low_threshold_g: number }) => Number(s.weight_left_g) <= Number(s.low_threshold_g);

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

/**
 * Variants affected by low filament: printed in a material + colour whose active spools are all
 * low (or that has no active spool at all, when `includeMissing`).
 */
export function affectedVariants<V extends { filament_material: string | null; filament_colour: string | null }>(
  variants: V[],
  spools: { material: string; colour: string; weight_left_g: number; low_threshold_g: number; is_active: boolean }[],
): { variant: V; reason: "low" | "none" }[] {
  const byKey = new Map<string, { ok: boolean }>();
  for (const s of spools.filter((x) => x.is_active)) {
    const k = `${norm(s.material)}|${norm(s.colour)}`;
    const e = byKey.get(k) ?? { ok: false };
    if (!spoolIsLow(s)) e.ok = true;
    byKey.set(k, e);
  }
  const out: { variant: V; reason: "low" | "none" }[] = [];
  for (const v of variants) {
    if (!v.filament_material || !v.filament_colour) continue;
    const e = byKey.get(`${norm(v.filament_material)}|${norm(v.filament_colour)}`);
    if (!e) out.push({ variant: v, reason: "none" });
    else if (!e.ok) out.push({ variant: v, reason: "low" });
  }
  return out;
}

/** Grams of filament for an item. */
export const itemGrams = (perUnit: number | null | undefined, qty: number) => Math.round(Math.max(0, Number(perUnit ?? 0)) * Math.max(0, qty) * 10) / 10;
