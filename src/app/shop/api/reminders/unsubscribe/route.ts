import { z } from "zod";
import { body, json, route } from "@/shop/server/http";
import { unsubscribeByToken } from "@/shop/server/reminders";

/** One-click unsubscribe (the button on /reminders/unsubscribe/<token>). */
export const POST = route(
  async (req) => {
    const { token } = z.object({ token: z.string().max(100) }).parse(await body(req, 1024));
    await unsubscribeByToken(token);
    return json({ ok: true });
  },
  { rate: ["reminders-unsub", 20, 60 * 60_000] },
);
