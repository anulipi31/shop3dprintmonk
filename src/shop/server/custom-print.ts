import "server-only";
import { randomUUID } from "node:crypto";
import { getMaterials } from "@/lib/content";
import { integrations, serverEnv, uploadLimits } from "@/lib/env";
import { extensionOf, sanitizeFileName, sniffMatchesExtension } from "@/lib/files";
import { analyzeTriangles, type MeshAnalysis } from "@/lib/pricing/mesh";
import type { RateOverride } from "@/lib/pricing/estimate";
import { CUSTOM_PRINT_EXTENSIONS, CUSTOM_PRINT_MAX_MB, CUSTOM_PRINT_MAX_QTY, priceCustomPrint, QUALITIES, type CustomPrintOptions } from "@/shop/lib/custom-print";
import { ModelParseError, parseModel } from "@/shop/lib/model-parse";
import { sha256 } from "./auth/crypto";
import { ensureCart, getOwnerKey } from "./cart";
import { db, must, ShopError } from "./db";
import { onlinePaymentsAvailable } from "./env";
import { getSettings } from "./settings";

/**
 * Upload-to-buy custom prints. The browser uploads the model straight to the PRIVATE quote
 * bucket with a short-lived signed URL; the server then downloads the stored file, checks its
 * real type, measures it and prices it from src/config/pricing.ts. No price from the browser
 * is ever used. Files live under shop-custom/<shopper>/… and expire with their row.
 */

const ROOT = "shop-custom";
const PATH_RE = /^shop-custom\/[0-9a-f]{16}\/[0-9a-f-]{36}-[\w.-]{1,120}$/;
const ownerFolder = (ownerKey: string) => `${ROOT}/${sha256(ownerKey).slice(0, 16)}`;

export function maxCustomPrintBytes() {
  return Math.min(uploadLimits().maxFileBytes, CUSTOM_PRINT_MAX_MB * 1024 * 1024);
}

export async function customPrintAvailable() {
  const settings = await getSettings();
  return settings.storefront.customPrintEnabled && integrations.database && onlinePaymentsAvailable(settings);
}

async function assertEnabled() {
  const settings = await getSettings();
  if (!settings.storefront.customPrintEnabled) throw new ShopError("Custom printing isn't available right now.", 404, "disabled");
  if (!onlinePaymentsAvailable(settings)) throw new ShopError("Custom prints are prepaid and online payment is unavailable right now. Please request a quote instead.", 503, "payments_unavailable");
  return settings;
}

/** Materials customers can pick (published, not "unavailable"), with live rates. */
export async function customPrintMaterials(): Promise<(RateOverride & { colours: string | null })[]> {
  const all = await getMaterials();
  return all
    .filter((m) => m.availability !== "unavailable")
    .map((m) => ({ slug: m.slug, name: m.name, technology: m.technology, ratePerGram: m.ratePerGram ?? null, density: m.density ?? null, colours: m.colors ?? null }));
}

export async function customPrintPageData() {
  const settings = await getSettings();
  return {
    materials: (await customPrintMaterials()).map(({ slug, name, technology, colours }) => ({ slug, name, technology, colours })),
    colours: settings.storefront.customPrintColours,
    qualities: Object.entries(QUALITIES).map(([id, q]) => ({ id, label: q.label, detail: q.detail })),
    maxMb: Math.floor(maxCustomPrintBytes() / 1024 / 1024),
    maxQty: CUSTOM_PRINT_MAX_QTY,
    payments: onlinePaymentsAvailable(settings),
  };
}

/** Step 1: a signed upload URL for one model file. STEP files go to the quote form. */
export async function signCustomPrintUpload(name: string, size: number) {
  await assertEnabled();
  const ext = extensionOf(name);
  if (ext === "step" || ext === "stp") throw new ShopError("STEP files are quoted by our team. Please request a quote for this file.", 422, "quote");
  if (!(CUSTOM_PRINT_EXTENSIONS as readonly string[]).includes(ext)) throw new ShopError("Upload an STL, OBJ or 3MF file.", 422, "type");
  const max = maxCustomPrintBytes();
  if (size > max) throw new ShopError(`Files up to ${Math.floor(max / 1024 / 1024)} MB can be priced instantly. Please request a quote for bigger files.`, 422, "quote");
  const ownerKey = (await getOwnerKey(true))!;
  const safe = sanitizeFileName(name).slice(-120) || `model.${ext}`;
  const path = `${ownerFolder(ownerKey)}/${randomUUID()}-${safe}`;
  const { data, error } = await db().storage.from(serverEnv.quoteBucket).createSignedUploadUrl(path);
  if (error || !data) throw new ShopError("We couldn't prepare the upload. Please try again.", 502);
  return { signedUrl: data.signedUrl, path };
}

/** Step 2: download the stored file, check it is what it claims to be, and measure it. */
export async function measureCustomPrint(path: string, fileName: string) {
  await assertEnabled();
  const ownerKey = await getOwnerKey(false);
  if (!ownerKey || !PATH_RE.test(path) || !path.startsWith(`${ownerFolder(ownerKey)}/`) || path.includes("..")) throw new ShopError("Invalid upload.", 400);
  const ext = extensionOf(path);
  const bucket = db().storage.from(serverEnv.quoteBucket);
  const drop = () => bucket.remove([path]).catch(() => {});

  const { data: blob, error } = await bucket.download(path);
  if (error || !blob) throw new ShopError("We couldn't find the uploaded file. Please upload it again.", 404);
  if (blob.size > maxCustomPrintBytes()) {
    await drop();
    throw new ShopError("The file is larger than allowed. Please request a quote.", 422, "quote");
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (!buf.length || !sniffMatchesExtension(ext, buf.subarray(0, 4096), buf.length)) {
    await drop();
    throw new ShopError(`The content doesn't look like a valid .${ext} file.`, 422, "type");
  }
  let analysis: MeshAnalysis;
  try {
    analysis = analyzeTriangles(parseModel(ext, buf));
  } catch (e) {
    await drop();
    if (e instanceof ModelParseError && e.message === "TOO_COMPLEX") throw new ShopError("This model is very detailed, so our team will price it. Please request a quote.", 422, "quote");
    throw new ShopError(e instanceof ModelParseError ? e.message : "We couldn't read this model. Please check the file or request a quote.", 422, "parse");
  }
  const row: { id: string } | null = must(
    await db()
      .from("shop_custom_prints")
      .insert({ owner_key: ownerKey, storage_path: path, file_name: fileName.slice(0, 200) || path.split("/").pop(), file_ext: ext, file_size: buf.length, analysis, status: "measured" })
      .select("id")
      .single(),
    "save print",
  );
  return { id: row!.id, analysis: publicAnalysis(analysis) };
}

const publicAnalysis = (a: MeshAnalysis) => ({
  sizeMm: a.size.map((s) => Math.round(s * 10) / 10),
  volumeCm3: Math.round(a.volumeMm3 / 100) / 10,
  triangles: a.triangles,
  watertight: a.watertight,
});

async function ownedPrint(id: string, statuses: string[]) {
  const ownerKey = await getOwnerKey(false);
  if (!ownerKey) throw new ShopError("Please upload your model again.", 404);
  const { data } = await db().from("shop_custom_prints").select("id, analysis, status, owner_key").eq("id", id).eq("owner_key", ownerKey).in("status", statuses).maybeSingle();
  if (!data) throw new ShopError("Please upload your model again.", 404);
  return { ...data, ownerKey } as { id: string; analysis: MeshAnalysis; status: string; owner_key: string; ownerKey: string };
}

async function price(analysis: MeshAnalysis, o: CustomPrintOptions) {
  const settings = await assertEnabled();
  if (!settings.storefront.customPrintColours.includes(o.colour)) throw new ShopError("Pick one of the listed colours.", 422, "colour");
  const gstRate = settings.tax.defaultGstRate;
  const result = priceCustomPrint(analysis, o, { materials: await customPrintMaterials(), pricesIncludeTax: settings.tax.pricesIncludeTax, gstRate });
  return { result, gstRate };
}

/** Step 3: price the measured model for the chosen options (shown, not stored). */
export async function quoteCustomPrint(id: string, o: CustomPrintOptions) {
  const p = await ownedPrint(id, ["measured"]);
  return (await price(p.analysis, o)).result;
}

/** Step 4: re-price on the server and put the print in the cart at that price. */
export async function addCustomPrintToCart(id: string, o: CustomPrintOptions) {
  const p = await ownedPrint(id, ["measured"]);
  const { result, gstRate } = await price(p.analysis, o);
  if (!result.ok) throw new ShopError(result.reasons[0] ?? "This model needs a manual quote.", 422, "quote");
  await ensureCart(p.ownerKey);
  must(
    await db()
      .from("shop_custom_prints")
      .update({
        technology: o.technology, material_slug: o.materialSlug, material_name: result.materialName, colour: o.colour, quality: o.quality,
        quantity: result.quantity, unit_price: result.unitPrice, gst_rate: gstRate, status: "in_cart",
        updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      })
      .eq("id", p.id)
      .eq("status", "measured"),
    "add print",
  );
  return result;
}

/**
 * Cron: delete expired prints nobody bought (30 days) and their files, plus uploads that were
 * never measured (the browser stopped after uploading) once they are a day old.
 */
export async function expireCustomPrints() {
  const bucket = db().storage.from(serverEnv.quoteBucket);
  const { data } = await db().rpc("shop_expire_custom_prints", { p_limit: 200 });
  const paths = ((data ?? []) as { storage_path: string }[]).map((r) => r.storage_path).filter((p) => p.startsWith(`${ROOT}/`));
  const cutoff = Date.now() - 86_400_000;
  const { data: folders } = await bucket.list(ROOT, { limit: 50, sortBy: { column: "name", order: "asc" } });
  for (const folder of folders ?? []) {
    if (!/^[0-9a-f]{16}$/.test(folder.name)) continue;
    const { data: files } = await bucket.list(`${ROOT}/${folder.name}`, { limit: 100 });
    const old = (files ?? []).filter((f) => f.created_at && new Date(f.created_at).getTime() < cutoff).map((f) => `${ROOT}/${folder.name}/${f.name}`);
    if (!old.length) continue;
    const { data: linked } = await db().from("shop_custom_prints").select("storage_path").in("storage_path", old);
    const keep = new Set((linked ?? []).map((l) => l.storage_path as string));
    paths.push(...old.filter((p) => !keep.has(p)));
  }
  if (paths.length) await bucket.remove(paths).catch((e) => console.error("[shop] custom print cleanup:", e));
  return paths.length;
}

/** Short-lived download link for the team (admin order page). */
export async function customPrintDownloadUrl(storagePath: string, fileName: string) {
  if (!storagePath.startsWith(`${ROOT}/`)) return null;
  const { data } = await db().storage.from(serverEnv.quoteBucket).createSignedUrl(storagePath, 3600, { download: fileName });
  return data?.signedUrl ?? null;
}
