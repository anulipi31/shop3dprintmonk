import "server-only";
import { randomUUID } from "node:crypto";
import { extensionOf, sniffMatchesExtension } from "@/lib/files";
import { serverEnv } from "@/lib/env";
import { db, ShopError } from "./db";

/**
 * Customer and order photos (Phase 4: pre-dispatch photos, return photos, review photos).
 * They live in the PRIVATE quote bucket under shop-* folders and are only ever shown
 * through short-lived signed links. Type is checked from the file's bytes, not its name.
 */
export const PHOTO_EXTS = ["jpg", "jpeg", "png", "webp"] as const;
const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
export const MAX_PHOTO_MB = 8;

export type PhotoFile = { bytes: Uint8Array; ext: string; type: string };

/** Reads and checks up to `max` image files from a form field. Throws a friendly 422 otherwise. */
export async function readPhotos(form: FormData, field: string, max: number): Promise<PhotoFile[]> {
  const files = form.getAll(field).filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > max) throw new ShopError(`Add up to ${max} photos.`, 422, "photos");
  const out: PhotoFile[] = [];
  for (const f of files) {
    const ext = extensionOf(f.name);
    if (!(PHOTO_EXTS as readonly string[]).includes(ext)) throw new ShopError("Photos must be JPG, PNG or WebP.", 422, "photos");
    if (f.size > MAX_PHOTO_MB * 1024 * 1024) throw new ShopError(`Each photo must be under ${MAX_PHOTO_MB} MB.`, 422, "photos");
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (!sniffMatchesExtension(ext, bytes.subarray(0, 4096), bytes.length)) throw new ShopError("One of the photos isn't a valid image.", 422, "photos");
    out.push({ bytes, ext: ext === "jpeg" ? "jpg" : ext, type: TYPES[ext] });
  }
  return out;
}

const bucket = () => db().storage.from(serverEnv.quoteBucket);

/** Stores a photo under `folder` (e.g. "shop-returns/<id>") and returns its storage path. */
export async function storePhoto(folder: string, p: PhotoFile): Promise<string> {
  const path = `${folder}/${randomUUID()}.${p.ext}`;
  const { error } = await bucket().upload(path, p.bytes, { contentType: p.type, upsert: false });
  if (error) throw new ShopError("Couldn't save the photo. Please try again.", 502);
  return path;
}

/** Signed links for private photos (only shop-* paths). Missing ones are left out. */
export async function photoUrls(paths: string[], seconds = 3600): Promise<Record<string, string>> {
  const ok = paths.filter((p) => /^shop-(orders|returns|reviews)\//.test(p));
  if (!ok.length) return {};
  const { data } = await bucket().createSignedUrls(ok, seconds);
  return Object.fromEntries((data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path!, d.signedUrl as string]));
}

export async function photoUrl(path: string | null | undefined, seconds = 3600): Promise<string | null> {
  if (!path) return null;
  return (await photoUrls([path], seconds))[path] ?? null;
}

export async function removePhotos(paths: string[]) {
  const ok = paths.filter((p) => /^shop-(orders|returns|reviews)\//.test(p));
  if (ok.length) await bucket().remove(ok).catch(() => undefined);
}

/** Bytes of a stored photo (to publish an approved review photo). */
export async function downloadPhoto(path: string): Promise<Blob | null> {
  if (!/^shop-(orders|returns|reviews)\//.test(path)) return null;
  const { data } = await bucket().download(path);
  return data ?? null;
}
