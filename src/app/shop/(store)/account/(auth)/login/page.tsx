import { redirect } from "next/navigation";
import { LoginForm } from "@/shop/components/account/AuthForms";
import { OtpLoginForm, SignInChooser } from "@/shop/components/account/OtpLogin";
import { safeNext } from "@/shop/lib/redirect";
import { noIndex } from "@/shop/seo";
import { getCustomer } from "@/shop/server/auth/customer";
import { otpPhoneAvailable } from "@/shop/server/otp";
import { getSettings } from "@/shop/server/settings";
import { SocialButtons } from "@/shop/components/account/SocialButtons";
import { Notice } from "@/shop/components/ui";
import { SOCIAL_ERRORS } from "@/shop/lib/social";
import { enabledSocialProviders } from "@/shop/server/social";

export const metadata = noIndex("Sign in");

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; social_error?: string }> }) {
  const { next, social_error } = await searchParams;
  if (await getCustomer()) redirect(safeNext(next));
  const [settings, social] = await Promise.all([getSettings(), enabledSocialProviders()]);
  const socialError = social_error && Object.hasOwn(SOCIAL_ERRORS, social_error) ? SOCIAL_ERRORS[social_error] : null;
  return (
    <>
      <h1 className="h-section">Sign in</h1>
      <p className="mt-2 text-muted">Welcome back! Sign in to view orders and check out faster.</p>
      {socialError && <div className="mt-6"><Notice tone="danger">{socialError}</Notice></div>}
      {social.length > 0 && <div className="mt-8"><SocialButtons providers={social} next={next} /></div>}
      <div className={social.length ? "mt-6" : "mt-8"}>
        {settings.storefront.otpLoginEnabled ? (
          <SignInChooser password={<LoginForm next={next} />} otp={<OtpLoginForm phone={otpPhoneAvailable()} next={next} />} />
        ) : (
          <LoginForm next={next} />
        )}
      </div>
    </>
  );
}
