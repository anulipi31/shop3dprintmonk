import "server-only";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { cache } from "react";
import { z } from "zod";
import { sniffMatchesExtension } from "@/lib/files";
import { instagramPostUrl, isPrivateAddress } from "@/shop/lib/marketing";
import type { ProductCardData } from "@/shop/lib/types";
import { getProductsByIds } from "./catalog";
import { db, must, ShopError, shopConfigured } from "./db";
import { readPhotos } from "./photos";

/**
 * "Shop the look" (Phase 5): Instagram photos chosen by the team, each linked to products.
 * Images are uploaded, or copied from a pasted image link, into the public shop-media bucket
 * (folder looks/) — the storefront never depends on Instagram or its API.
 */

export type Look = { id: string; imageUrl: string; caption: string | null; instagramUrl: string | null; products: ProductCardData[] };
export type LookRow = { id: string; image_url: string; image_path: string | null; caption: string | null; instagram_url: string | null; product_ids: string[]; sort_order: number; is_active: boolean; created_at: string };

const MAX_BYTES = 8 * 1024 * 1024;
const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** Active looks with their (active) products, for the homepage. */
export const getLooks = cache(async (limit = 12): Promise<Look[]> => {
  if (!shopConfigured()) return [];
  const { data } = await db().from("shop_looks").select("id, image_url, caption, instagram_url, product_ids").eq("is_active", true).order("sort_order").order("created_at", { ascending: false }).limit(limit);
  const rows = data ?? [];
  const products = await getProductsByIds([...new Set(rows.flatMap((r) => (r.product_ids ?? []) as string[]))]);
  const byId = new Map(products.map((p) => [p.id, p]));
  return rows
    .map((r) => ({ id: r.id, imageUrl: r.image_url, caption: r.caption, instagramUrl: r.instagram_url, products: ((r.product_ids ?? []) as string[]).map((id) => byId.get(id)).filter((p): p is ProductCardData => !!p) }))
    .filter((l) => l.products.length > 0);
});

export async function listLooksAdmin() {
  const { data } = await db().from("shop_looks").select("*").order("sort_order").order("created_at", { ascending: false });
  return (data ?? []) as LookRow[];
}

/** Image type from the first bytes (the extension of a link means nothing). */
function sniffImage(b: Uint8Array): "jpg" | "png" | "webp" | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

/**
 * Copies an image from a pasted https link. Guarded against reaching internal services: only
 * https on port 443, every host (and each redirect) must resolve to public addresses only, at
 * most 3 redirects, 8 MB and 10 seconds, and the bytes must be a JPG, PNG or WebP image.
 */
export async function fetchRemoteImage(raw: string): Promise<{ bytes: Uint8Array; ext: "jpg" | "png" | "webp" }> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ShopError("Paste a full image link starting with https://", 422, "url");
  }
  for (let hop = 0; hop < 4; hop++) {
    if (url.protocol !== "https:" || (url.port && url.port !== "443") || url.username || url.password) throw new ShopError("Only https image links can be imported.", 422, "url");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (/^[\d.]+$/.test(host) || host.includes(":") || /(^|\.)(localhost|local|internal)$/i.test(host)) throw new ShopError("That link points to a private address.", 422, "url");
    const addrs = await lookup(host, { all: true }).catch(() => []);
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new ShopError("That link can't be reached or points to a private address.", 422, "url");
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { Accept: "image/*" } }).catch(() => null);
    if (!res) throw new ShopError("Couldn't download that image. Upload the file instead.", 422, "url");
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, url);
      continue;
    }
    if (!res.ok || !res.body) throw new ShopError(`The image link answered ${res.status}. Upload the file instead.`, 422, "url");
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new ShopError("Images must be under 8 MB.", 422, "url");
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new ShopError("Images must be under 8 MB.", 422, "url");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.length; }
    const ext = sniffImage(bytes);
    if (!ext || !sniffMatchesExtension(ext, bytes.subarray(0, 4096), bytes.length)) throw new ShopError("That link isn't a JPG, PNG or WebP image.", 422, "url");
    return { bytes, ext };
  }
  throw new ShopError("Too many redirects. Upload the file instead.", 422, "url");
}

async function storeLookImage(bytes: Uint8Array, ext: "jpg" | "png" | "webp") {
  const path = `looks/${new Date().getFullYear()}/${randomUUID()}.${ext}`;
  const up = await db().storage.from("shop-media").upload(path, bytes, { contentType: TYPES[ext], cacheControl: "31536000", upsert: false });
  if (up.error) throw new ShopError(`Upload failed: ${up.error.message}`, 502);
  return { path, url: db().storage.from("shop-media").getPublicUrl(path).data.publicUrl };
}

export const lookSchema = z.object({
  id: z.uuid().nullable().optional(),
  caption: z.string().trim().max(300).default(""),
  instagramUrl: z.string().trim().max(300).default("").refine((v) => !v || !!instagramPostUrl(v), "Use a link to an Instagram post or reel, e.g. https://www.instagram.com/p/…"),
  productIds: z.array(z.uuid()).min(1, "Link at least one product").max(12),
  sortOrder: z.coerce.number().int().min(0).max(10000).default(100),
  isActive: z.boolean().default(true),
  imageUrl: z.string().trim().max(1000).default(""),
});

/** Create or update a look. A new look needs an uploaded image or an image link to copy. */
export async function saveLook(form: FormData) {
  const json = JSON.parse(String(form.get("data") ?? "{}"));
  const l = lookSchema.parse(json);
  const [file] = await readPhotos(form, "image", 1);
  let image: { path: string; url: string } | null = null;
  if (file) image = await storeLookImage(file.bytes, file.ext as "jpg" | "png" | "webp");
  else if (l.imageUrl) {
    const got = await fetchRemoteImage(l.imageUrl);
    image = await storeLookImage(got.bytes, got.ext);
  }
  if (!l.id && !image) throw new ShopError("Upload a photo or paste an image link.", 422, "image");
  const row = {
    caption: l.caption || null, instagram_url: l.instagramUrl ? instagramPostUrl(l.instagramUrl) : null, product_ids: l.productIds,
    sort_order: l.sortOrder, is_active: l.isActive, ...(image ? { image_url: image.url, image_path: image.path } : {}),
  };
  if (l.id) {
    const { data: before } = await db().from("shop_looks").select("image_path").eq("id", l.id).maybeSingle();
    must(await db().from("shop_looks").update(row).eq("id", l.id), "save look");
    if (image && before?.image_path) await db().storage.from("shop-media").remove([before.image_path]).catch(() => undefined);
    return l.id;
  }
  const { data, error } = await db().from("shop_looks").insert(row).select("id").single();
  if (error) {
    if (image) await db().storage.from("shop-media").remove([image.path]).catch(() => undefined);
    throw new ShopError("Couldn't save the look.", 500);
  }
  return data.id as string;
}

export async function deleteLook(id: string) {
  const { data } = await db().from("shop_looks").select("image_path").eq("id", id).maybeSingle();
  must(await db().from("shop_looks").delete().eq("id", id), "delete look");
  if (data?.image_path) await db().storage.from("shop-media").remove([data.image_path]).catch(() => undefined);
}
