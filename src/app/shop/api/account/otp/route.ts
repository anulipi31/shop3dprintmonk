import { z } from "zod";
import { body, json, route } from "@/shop/server/http";
import { requestLoginCode, verifyLoginCode } from "@/shop/server/otp";

export const dynamic = "force-dynamic";

const input = z.discriminatedUnion("step", [
  z.object({ step: z.literal("send"), identifier: z.string().trim().min(3).max(254) }),
  z.object({ step: z.literal("verify"), identifier: z.string().trim().min(3).max(254), code: z.string().trim().min(4).max(12) }),
]);

/** Sign in with a one-time code: step "send" emails/texts a code, step "verify" signs in. */
export const POST = route(
  async (req, { ip }) => {
    const d = input.parse(await body(req, 2048));
    if (d.step === "send") return json(await requestLoginCode(d.identifier, ip));
    return json(await verifyLoginCode(d.identifier, d.code));
  },
  { rate: ["otp", 30, 10 * 60_000] },
);
