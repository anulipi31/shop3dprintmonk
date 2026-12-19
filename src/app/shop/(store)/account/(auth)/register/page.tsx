import { redirect } from "next/navigation";
import { RegisterForm } from "@/shop/components/account/AuthForms";
import { shopHref } from "@/shop/config";
import { noIndex } from "@/shop/seo";
import { getCustomer } from "@/shop/server/auth/customer";
import { SocialButtons } from "@/shop/components/account/SocialButtons";
import { enabledSocialProviders } from "@/shop/server/social";

export const metadata = noIndex("Create an account");

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await getCustomer()) redirect(shopHref("/account"));
  const social = await enabledSocialProviders();
  return (
    <>
      <h1 className="h-section">Create an account</h1>
      <p className="mt-2 text-muted">It takes a minute. We&apos;ll email you a 6-digit code to confirm your address.</p>
      {social.length > 0 && <div className="mt-8"><SocialButtons providers={social} next={next} /></div>}
      <div className={social.length ? "mt-6" : "mt-8"}><RegisterForm next={next} /></div>
    </>
  );
}
