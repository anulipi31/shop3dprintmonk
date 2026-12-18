import { redirect } from "next/navigation";
import { LoginForm } from "@/shop/components/account/AuthForms";
import { OtpLoginForm, SignInChooser } from "@/shop/components/account/OtpLogin";
import { safeNext } from "@/shop/lib/redirect";
import { noIndex } from "@/shop/seo";
import { getCustomer } from "@/shop/server/auth/customer";
import { otpPhoneAvailable } from "@/shop/server/otp";
import { getSettings } from "@/shop/server/settings";

export const metadata = noIndex("Sign in");

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await getCustomer()) redirect(safeNext(next));
  const settings = await getSettings();
  return (
    <>
      <h1 className="h-section">Sign in</h1>
      <p className="mt-2 text-muted">Welcome back! Sign in to view orders and check out faster.</p>
      <div className="mt-8">
        {settings.storefront.otpLoginEnabled ? (
          <SignInChooser password={<LoginForm next={next} />} otp={<OtpLoginForm phone={otpPhoneAvailable()} next={next} />} />
        ) : (
          <LoginForm next={next} />
        )}
      </div>
    </>
  );
}
