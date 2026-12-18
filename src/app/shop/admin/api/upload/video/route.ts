import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  VIDEO_MAX_BYTES,
  VIDEO_MAX_MB,
  VIDEO_PATH_RE,
  VIDEO_TYPES,
  sniffVideo,
  videoExtension,
  type VideoExtension,
} from "@/shop/lib/media";
import { assertAdmin } from "@/shop/server/auth/admin";
import { db, ShopError } from "@/shop/server/db";
import { body, json, route } from "@/shop/server/http";

export const dynamic = "force-dynamic";

const input = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("sign"),
    name: z.string().min(1).max(200),
    size: z.number().int().positive(),
  }),
  z.object({
    step: z.literal("confirm"),
    path: z.string().regex(VIDEO_PATH_RE),
  }),
]);

/**
 * Product videos are too big to pass through a serverless function, so the admin uploads them
 * straight to storage with a short-lived signed URL ("sign"), then asks the server to check the
 * file ("confirm"): real MP4/WebM content and size limit, or it is deleted again.
 */
export const POST = route(
  async (req) => {
    await assertAdmin("products");
    const r = input.parse(await body(req, 4096));
    const bucket = db().storage.from("shop-media");

    if (r.step === "sign") {
      const ext = videoExtension(r.name);
      if (!ext) throw new ShopError("Use an MP4 or WebM video.", 422);
      if (r.size > VIDEO_MAX_BYTES)
        throw new ShopError(
          `Videos must be under ${VIDEO_MAX_MB} MB. Shorter clips (5–20 s) load fastest.`,
          422,
        );
      const path = `videos/${new Date().getFullYear()}/${randomUUID()}.${ext}`;
      const { data, error } = await bucket.createSignedUploadUrl(path);
      if (error || !data)
        throw new ShopError(
          `Could not prepare the upload: ${error?.message ?? "unknown error"}`,
          502,
        );
      return json({
        signedUrl: data.signedUrl,
        path,
        contentType: VIDEO_TYPES[ext],
      });
    }

    const ext = r.path.split(".").pop() as VideoExtension;
    const [dir, file] = [
      r.path.slice(0, r.path.lastIndexOf("/")),
      r.path.slice(r.path.lastIndexOf("/") + 1),
    ];
    const { data: listed } = await bucket.list(dir, { search: file, limit: 1 });
    const size = Number(
      (listed?.[0]?.metadata as { size?: number } | undefined)?.size ?? 0,
    );
    const { data: pub } = bucket.getPublicUrl(r.path);
    const head = await fetch(pub.publicUrl, {
      headers: { Range: "bytes=0-63" },
      signal: AbortSignal.timeout(15_000),
    })
      .then(async (res) =>
        res.ok ? new Uint8Array(await res.arrayBuffer()).slice(0, 64) : null,
      )
      .catch(() => null);
    if (!size || !head || size > VIDEO_MAX_BYTES || !sniffVideo(ext, head)) {
      await bucket.remove([r.path]);
      throw new ShopError(
        !size || !head
          ? "The upload didn't arrive. Please try again."
          : size > VIDEO_MAX_BYTES
            ? `Videos must be under ${VIDEO_MAX_MB} MB.`
            : `This doesn't look like a valid .${ext} video.`,
        422,
      );
    }
    return json({ url: pub.publicUrl, path: r.path }, 201);
  },
  { rate: ["admin-video", 30, 10 * 60_000] },
);
