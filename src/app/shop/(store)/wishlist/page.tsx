import Link from "next/link";
import { redirect } from "next/navigation";
import { shopHref } from "@/shop/config";
import { WishlistItems } from "@/shop/components/WishlistItems";
import { noIndex } from "@/shop/seo";
import { getCustomer } from "@/shop/server/auth/customer";

export const metadata = noIndex("Wishlist");
export const dynamic = "force-dynamic";

/** Guests' wishlist (kept on this device). Signed-in customers see it in their account, with the account menu. */
export default async function WishlistPage() {
  if (await getCustomer()) redirect(shopHref("/account/wishlist"));
  return (
    <div className="container-x py-10">
      <h1 className="h-section">Your wishlist</h1>
      <p className="mt-2 text-muted">Products you&apos;ve saved on this device. <Link href={shopHref("/account/login?next=/account/wishlist")} className="font-semibold text-accent-ink underline">Sign in</Link> to keep them across devices.</p>
      <div className="mt-8"><WishlistItems /></div>
    </div>
  );
}
