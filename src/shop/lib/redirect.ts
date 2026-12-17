import { shopHref } from "@/shop/config";

/** Only allow same-site relative redirects after sign-in (prevents open redirects). */
export const safeNext = (n: string | null | undefined) => (n && /^\/(?!\/)[\w\-./?=&#%]*$/.test(n) ? shopHref(n) : shopHref("/account"));
