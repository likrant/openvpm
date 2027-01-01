"use client";

import { useLocale, useTranslations } from "next-intl";
import { Suspense, useEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  AlertTriangle,
  Bot,
  Calendar,
  CheckCircle2,
  FileText,
  LayoutDashboard,
  Loader2,
  Package,
  PawPrint,
  Receipt,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { PawMark } from "@/components/brand/paw-mark";
import { cn, initials, isValidEmail } from "@/lib/utils";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  AUTH_PASSWORD_MAX_LENGTH,
  AUTH_PASSWORD_MIN_LENGTH,
} from "@/lib/auth-password-policy";
import {
  AUTH_EMAIL_MAX_LENGTH,
  AUTH_PRACTICE_NAME_MAX_LENGTH,
  isAuthEmailLengthValid,
  isRequiredAuthTextValid,
} from "@/lib/auth-input-policy";
import { isSafeCheckoutRedirectUrl } from "@/lib/checkout-redirect";
import {
  acquisitionFromSearchParams,
  acquisitionWithFunnelVisitorId,
} from "@/lib/acquisition";
import { FUNNEL_EVENTS, type SignupArm } from "@/lib/funnel-analytics";
import { trackSignupFunnelEvent } from "@/lib/track-funnel-event";
import { getFunnelVisitorId } from "@/lib/funnel-visitor";
import { previewArmFor, type PreviewArm } from "@/lib/billing/preview";
import {
  CLINIC_REGION_OPTIONS,
  type ClinicRegionCode,
} from "@/lib/locale/clinic-regions";
import { safeAuthNextPath } from "@/lib/auth-redirect";
import { UnlistedCountryNote } from "@/components/onboarding/unlisted-country-note";
type RegistrationCountry = ClinicRegionCode | "OTHER" | "";
const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

export interface RegisterFormProps {
  hostedBilling: boolean;
  cardRequired: boolean;
  trialDays: number;
  monthlyPriceUsd: number;
  annualPriceUsd: number | null;
  /** Share of card-required signups that explore a preview before the card. */
  previewPercent?: number;
}

export default function RegisterForm(props: RegisterFormProps) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-white">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      }
    >
      <RegisterPageInner {...props} />
    </Suspense>
  );
}

function RegisterPageInner({
  hostedBilling,
  cardRequired,
  trialDays,
  monthlyPriceUsd,
  annualPriceUsd,
  previewPercent = 0,
}: RegisterFormProps) {
  const tr = useTranslations("registerRegisterForm");
  const locale = useLocale();
  const countryNames = new Intl.DisplayNames([locale], { type: "region" });
  const router = useRouter();
  const searchParams = useSearchParams();
  const cloudIntent = searchParams.get("intent") === "cloud";
  const nextPath = safeAuthNextPath(searchParams.get("next"), "/");
  const acquisition = acquisitionFromSearchParams(searchParams);
  const [practiceName, setPracticeName] = useState("");
  const [country, setCountry] = useState<RegistrationCountry>("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Mirrors the server's assignment from the same funnel id, so the copy
  // matches what registration will do.
  const [previewArm, setPreviewArm] = useState<PreviewArm>("control");
  useEffect(() => {
    if (!cardRequired || previewPercent <= 0) return;
    setPreviewArm(
      previewArmFor(
        acquisition?.funnelId ?? getFunnelVisitorId(),
        previewPercent,
      ),
    );
    // Assigned once per mount from the attribution snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stable arm
  }, []);
  const previewFirst = cardRequired && previewArm === "preview";
  const cardFirst = cardRequired && !previewFirst;
  const [yearly, setYearly] = useState(false);
  const annual = cardFirst && annualPriceUsd !== null && yearly;
  const form = useRef<HTMLFormElement>(null);
  // The fields show before this page finishes loading, so a visitor on a slow
  // connection, or their browser, may have filled some in. Keep those answers.
  useEffect(() => {
    if (!form.current) return;
    const filled = new FormData(form.current);
    const answer = (name: string) => String(filled.get(name) ?? "");
    setPracticeName(answer("practiceName"));
    setEmail(answer("email"));
    setCountry(answer("country") as RegistrationCountry);
    setPassword(answer("password"));
    setYearly(answer("cadence") === "year");
  }, []);
  const reportedArm: SignupArm =
    cardRequired && previewPercent > 0 ? previewArm : "unassigned";

  const landingTracked = useRef(false);
  useEffect(() => {
    if (landingTracked.current) return;
    landingTracked.current = true;
    trackSignupFunnelEvent(FUNNEL_EVENTS.signupLand, {
      intent: cloudIntent ? "cloud" : "default",
      source: acquisition?.source ?? "none",
      campaign: acquisition?.campaign ?? "none",
    });
    trackSignupFunnelEvent(FUNNEL_EVENTS.signupAccountViewed, {
      source: acquisition?.source ?? "none",
      step: "account",
    });
  }, [cloudIntent, acquisition?.source, acquisition?.campaign]);

  const registerMutation = trpc.auth.register.useMutation({
    onSuccess: async (data) => {
      trackSignupFunnelEvent(FUNNEL_EVENTS.signupSucceeded, {
        step: "account",
        arm: reportedArm,
      });
      if (data.checkoutUrl && !isSafeCheckoutRedirectUrl(data.checkoutUrl)) {
        toast.error(tr("hostedCheckoutIsUnavailablePleaseTryAgain"));
        setLoading(false);
        return;
      }

      // Sign in now, so the owner lands in the workspace instead of a login
      // form: straight away for a preview, card-free trial, or self-hosted
      // clinic, and on the way back from Stripe Checkout otherwise.
      const signedIn = await signIn("credentials", {
        email: email.trim().toLowerCase(),
        password,
        redirect: false,
      })
        .then((result) => result?.ok === true)
        .catch(() => false);
      if (data.checkoutUrl) {
        // A failed sign-in only means Stripe returns the owner through login.
        window.location.href = data.checkoutUrl;
        return;
      }
      if (signedIn) {
        // Full document navigation, NOT router.push: the logo link prefetched
        // "/" while logged out, so the router cache holds a redirect to
        // /login for up to 30s and push would replay it, bouncing brand-new
        // accounts to the login page right after signup.
        window.location.assign(nextPath);
      } else {
        toast.success(tr("accountCreatedPleaseSignIn"));
        router.push(`/login?next=${encodeURIComponent(nextPath)}`);
      }
    },
    onError: (err) => {
      toast.error(err.message);
      setError(err.message);
      setLoading(false);
    },
  });

  function validate(): string | null {
    if (practiceName.trim().length < 2)
      return "Add your practice name to continue.";
    if (practiceName.trim().length > AUTH_PRACTICE_NAME_MAX_LENGTH)
      return `Practice name must be at most ${AUTH_PRACTICE_NAME_MAX_LENGTH} characters.`;
    if (!isValidEmail(email)) return "Add a valid work email.";
    if (!isAuthEmailLengthValid(email))
      return `Email must be at most ${AUTH_EMAIL_MAX_LENGTH} characters.`;
    if (!country) return "Choose your clinic country.";
    if (country === "OTHER")
      return "Hosted workspaces are not available in your country yet.";
    if (password.length < AUTH_PASSWORD_MIN_LENGTH)
      return `Use at least ${AUTH_PASSWORD_MIN_LENGTH} characters for the password.`;
    if (password.length > AUTH_PASSWORD_MAX_LENGTH)
      return `Use at most ${AUTH_PASSWORD_MAX_LENGTH} characters for the password.`;
    return null;
  }

  const canSubmit =
    isRequiredAuthTextValid(practiceName, AUTH_PRACTICE_NAME_MAX_LENGTH, 2) &&
    isAuthEmailLengthValid(email) &&
    isValidEmail(email) &&
    country !== "" &&
    country !== "OTHER" &&
    password.length >= AUTH_PASSWORD_MIN_LENGTH &&
    password.length <= AUTH_PASSWORD_MAX_LENGTH;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading || registerMutation.isPending) return;
    const message = validate();
    if (message) {
      setError(message);
      return;
    }
    setError("");
    setLoading(true);
    trackSignupFunnelEvent(FUNNEL_EVENTS.signupSubmitted, {
      step: "account",
      arm: reportedArm,
    });
    const registrationAcquisition = acquisitionWithFunnelVisitorId(
      acquisition,
      getFunnelVisitorId(),
    );
    registerMutation.mutate({
      email: email.trim().toLowerCase(),
      password,
      practiceName: practiceName.trim(),
      country: country as ClinicRegionCode,
      acquisition: registrationAcquisition,
      billingCadence: annual ? "year" : "month",
    });
  }

  return (
    <div className="grid min-h-screen min-w-0 overflow-x-hidden lg:grid-cols-2">
      {/* Left pane: the form, on clean white */}
      <div className="flex min-w-0 items-start justify-center bg-white px-6 py-10 sm:px-10">
        <div className="min-w-0 w-full max-w-md">
          <div className="flex items-center justify-between gap-4">
            <Link
              href="/"
              className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-primary"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <PawMark className="h-4 w-4" />
              </span>
              OpenVPM {cloudIntent ? tr("cloud") : ""}
            </Link>
          </div>

          <h1 className="mt-8 font-heading text-3xl font-bold tracking-tight text-slate-950">
            Create your workspace
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            You can customize your clinic after signup.
            {previewFirst
              ? tr("nextExploreYourWorkspaceWithSampleData")
              : cardFirst
              ? " Next, pay securely through Stripe."
              : hostedBilling
                ? tr("yourFreeTrialStartsImmediately")
                : tr("yourSelfHostedWorkspaceIsFree")}
          </p>

          <form ref={form} onSubmit={handleSubmit} className="mt-8 grid min-w-0 gap-4">
            {error ? (
              <div role="alert" className="rounded-md border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
                {error}
              </div>
            ) : null}

            <FormField label="Practice name" htmlFor="practiceName">
              <Input
                id="practiceName"
                name="practiceName"
                value={practiceName}
                onChange={(event) => {
                  setPracticeName(event.target.value);
                  setError("");
                }}
                minLength={2}
                placeholder="Neighborhood Veterinary"
                autoComplete="organization"
                maxLength={AUTH_PRACTICE_NAME_MAX_LENGTH}
                required
              />
            </FormField>
            <FormField label="Work email" htmlFor="email">
              <Input
                id="email"
                name="email"
                type="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setError("");
                }}
                placeholder="you@clinic.com"
                autoComplete="email"
                maxLength={AUTH_EMAIL_MAX_LENGTH}
                required
              />
            </FormField>

            <FormField
              label={tr("clinicCountry")}
              htmlFor="country"
              className="min-w-0"
              description={tr("thisSetsYourCurrencyTaxDefaultsTime")}
            >
              <select
                id="country"
                name="country"
                className={selectClass}
                value={country}
                autoComplete="country"
                onChange={(event) => {
                  setCountry(event.target.value as RegistrationCountry);
                  setError("");
                }}
                required
              >
                <option value="">{tr("chooseYourClinicCountry")}</option>
                {CLINIC_REGION_OPTIONS.map((option) => (
                  <option key={option.code} value={option.code}>
                    {countryNames.of(option.code) ?? option.label}
                  </option>
                ))}
                <option value="OTHER">{tr("anotherCountry")}</option>
              </select>
            </FormField>

            {country && country !== "US" && country !== "OTHER" ? (
              <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  {tr("openVPMCanFormatThisWorkspaceForYour")}
                </p>
              </div>
            ) : null}

            {country === "OTHER" ? <UnlistedCountryNote /> : null}

            <FormField
              label={tr("password")}
              htmlFor="password"
              className="min-w-0"
              description={tr("atLeastCharacters", { aUTHPASSWORDMINLENGTH: String(AUTH_PASSWORD_MIN_LENGTH) })}
            >
              <Input
                id="password"
                name="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={tr("createAPassword")}
                autoComplete="new-password"
                minLength={AUTH_PASSWORD_MIN_LENGTH}
                maxLength={AUTH_PASSWORD_MAX_LENGTH}
                required
              />
            </FormField>

            {cardFirst && annualPriceUsd !== null && (
              <fieldset className="grid gap-2 text-sm">
                <legend className="mb-2 font-medium">Billing per active location</legend>
                <label className="flex items-center gap-2">
                  <input type="radio" name="cadence" value="month" className="accent-primary" checked={!yearly} onChange={() => setYearly(false)} />
                  Monthly · $0.99 first month, then ${monthlyPriceUsd}/month
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="cadence" value="year" className="accent-primary" checked={yearly} onChange={() => setYearly(true)} />
                  Annual · ${annualPriceUsd}/year
                </label>
              </fieldset>
            )}

            {!canSubmit && password.length > 0 && country !== "OTHER" && (
              <p role="status" className="text-center text-xs text-slate-600">
                {validate()}
              </p>
            )}
            <Button
              type="submit"
              disabled={!canSubmit || loading || registerMutation.isPending}
              className="mt-1 w-full"
            >
              {loading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {tr("creatingYourWorkspace")}
                </>
              ) : (
                <>
                  {previewFirst ? tr("buildMyWorkspace") : cardFirst ? tr("continueToSecureCheckout") : hostedBilling ? tr("startMyFreeTrial") : tr("createMyWorkspace")}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </>
              )}
            </Button>

            <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              {hostedBilling && !cardRequired ? `Free for ${trialDays} days.` : hostedBilling ? "" : "Free, open-source software."}
              {previewFirst ? " No card needed to look around." : annual ? " Card required. Billed annually." : cardFirst ? (annualPriceUsd === null ? " Card required. $0.99 for your first month, then $99/month per location." : " Card required.") : hostedBilling ? " No credit card required." : ""}
            </p>

            {cardFirst && (
              <p className="text-center text-xs leading-5 text-slate-500">
                {annual
                  ? `$${annualPriceUsd} USD today and each year per active location`
                  : `After your first month, $${monthlyPriceUsd} USD/month per active location`},
                plus applicable taxes and usage overages.{" "}
                <a href="https://openvpm.com/pricing" className="underline" target="_blank" rel="noreferrer">
                  View allowances and overage rates
                </a>. Billing starts automatically. Cancel in Settings → Plan &amp;
                Billing before your next renewal.
              </p>
            )}

            <p className="text-center text-xs text-slate-400">
              {tr.rich("legalAgreement", {
                terms: (chunks) => <Link href="/legal/terms" className="underline underline-offset-2 hover:text-slate-600">{chunks}</Link>,
                privacy: (chunks) => <Link href="/legal/privacy" className="underline underline-offset-2 hover:text-slate-600">{chunks}</Link>,
              })}
            </p>
          </form>

          <p className="mt-8 text-center text-sm text-slate-500">
            {tr("alreadyHaveAnAccount")}{" "}
            <Link
              href={`/login?next=${encodeURIComponent(nextPath)}`}
              className="font-medium text-primary hover:underline"
            >
              {tr("signIn")}
            </Link>
          </p>
        </div>
      </div>

      {/* Right pane: gradient, with the platform flush to the bottom-right edge */}
      <div className="relative hidden overflow-hidden bg-[linear-gradient(135deg,#fff7ed_0%,#fdf2f8_45%,#ecfdf5_100%)] lg:block">
        <div className="relative z-10 px-12 pt-16">
          <h2 className="max-w-md font-heading text-3xl font-bold tracking-tight text-slate-950">
            A look inside your workspace
          </h2>
          <p className="mt-3 max-w-md text-sm leading-6 text-slate-600">
            Preview a sample schedule, patient list, and daily totals as you set up your practice.
          </p>
        </div>

        <div className="absolute bottom-0 right-0 left-16 top-52">
          <PlatformPreview practiceName={practiceName} />
        </div>
      </div>
    </div>
  );
}

function getNavLabels(tr: ReturnType<typeof useTranslations<"registerRegisterForm">>) {
  const NAV = [
    { label: tr("dashboard"), icon: LayoutDashboard },
    { label: tr("labelPatients"), icon: PawPrint },
    { label: tr("labelSchedule"), icon: Calendar },
    { label: tr("labelRecords"), icon: FileText },
    { label: tr("labelBilling"), icon: Receipt },
    { label: tr("labelInventory"), icon: Package },
  ];
  return NAV;
}

function getKpisLabels(tr: ReturnType<typeof useTranslations<"registerRegisterForm">>) {
  const KPIS = [
    { label: tr("labelTodaySVisits"), value: "8", icon: Calendar },
    { label: tr("labelNewPatients"), value: "3", icon: PawPrint },
    { label: tr("labelRevenue"), value: "$1,240", icon: Receipt },
  ];
  return KPIS;
}

// Appointment colors mirror the real schedule.
function getApptsLabels(tr: ReturnType<typeof useTranslations<"registerRegisterForm">>) {
  const APPTS = [
    { time: "9:00", title: tr("labelWellnessExam"), pet: "Biscuit", color: "#0d9488" },
    { time: "10:30", title: tr("labelVaccination"), pet: "Luna", color: "#2563eb" },
    { time: "1:15", title: tr("labelDentalCleaning"), pet: "Mango", color: "#0891b2" },
    { time: "3:00", title: tr("labelSickVisit"), pet: "Olive", color: "#dc2626" },
  ];
  return APPTS;
}

/**
 * A clean, value-first snapshot of the real app: the icon side nav, the
 * dashboard value cards, the day's schedule with appointment colors, and an
 * Ask AI card. Rendered flush to the bottom-right edge of the pane.
 */
function PlatformPreview({ practiceName }: { practiceName: string }) {
  const tr = useTranslations("registerRegisterForm");
  const NAV = getNavLabels(tr);
  const KPIS = getKpisLabels(tr);
  const APPTS = getApptsLabels(tr);
  const clinic = practiceName.trim() || "Neighborhood Veterinary";
  return (
    <div className="h-full w-full overflow-hidden rounded-tl-2xl border-l border-t border-white/80 bg-white shadow-2xl shadow-rose-200/40">
      <div className="flex h-full">
        {/* Side nav */}
        <aside className="flex w-[150px] shrink-0 flex-col border-r border-slate-100 bg-slate-50/70 p-3">
          <div className="flex items-center gap-2 px-1 pb-4">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-[10px] font-semibold text-primary-foreground">
              {initials(clinic)}
            </span>
            <span className="truncate font-heading text-sm font-semibold text-slate-900">
              {clinic}
            </span>
          </div>
          <nav className="space-y-1">
            {NAV.map(({ label, icon: Icon }, i) => (
              <div
                key={label}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-xs font-medium",
                  i === 0 ? "bg-primary/10 text-primary" : "text-slate-500",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </div>
            ))}
          </nav>
          <div className="mt-auto flex items-center gap-2 px-1 pt-3">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
              DV
            </span>
            <span className="truncate text-[11px] text-slate-500">{tr("drVet")}</span>
          </div>
        </aside>

        {/* Main */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <p className="font-heading text-sm font-semibold text-slate-900">
              {tr("dashboard")}
            </p>
            <span className="rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground">
              {tr("new")}
            </span>
          </div>

          <div className="flex-1 space-y-3 p-4">
            {/* Value cards */}
            <div className="grid grid-cols-3 gap-3">
              {KPIS.map(({ label, value, icon: Icon }) => (
                <div
                  key={label}
                  className="rounded-lg border border-slate-100 bg-white p-3"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <p className="mt-2 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    {label}
                  </p>
                  <p className="text-base font-semibold text-slate-950">
                    {value}
                  </p>
                </div>
              ))}
            </div>

            {/* Today's schedule with appointment colors */}
            <div className="rounded-lg border border-slate-100 p-3">
              <p className="text-xs font-semibold text-slate-900">
                {tr("todaysSchedule")}
              </p>
              <div className="mt-2 space-y-1.5">
                {APPTS.map((a) => (
                  <div
                    key={a.time}
                    className="flex items-center gap-3 rounded-md px-2.5 py-1.5"
                    style={{ backgroundColor: `${a.color}14` }}
                  >
                    <span className="w-10 text-[11px] font-medium text-slate-500">
                      {a.time}
                    </span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: a.color }}
                    />
                    <span className="text-xs font-medium text-slate-900">
                      {a.title}
                    </span>
                    <span className="ml-auto text-[11px] text-slate-500">
                      {a.pet}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Ask AI */}
            <div className="rounded-lg border border-slate-100 bg-primary/5 p-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Bot className="h-3.5 w-3.5" />
                </span>
                <p className="text-xs font-semibold text-slate-900">{tr("askAI")}</p>
              </div>
              <div className="mt-2 flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2">
                <span className="truncate text-[11px] text-slate-500">
                  {tr("whichPetsAreDueForVaccines")}
                </span>
                <span className="ml-auto rounded bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground">
                  {tr("ask")}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
