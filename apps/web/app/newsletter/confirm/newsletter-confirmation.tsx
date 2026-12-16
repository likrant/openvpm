"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

export function NewsletterConfirmation() {
  const tr = useTranslations("appNewsletterConfirmNewsletterConfirmation");
  const [token, setToken] = useState<string | null>(null);
  const activeToken = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "confirmed">("idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    function readLink() {
      // A second email link may open as a same-page fragment navigation.
      // Do not erase an already loaded token when Strict Mode repeats the effect.
      if (window.location.hash) {
        const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
        activeToken.current = value;
        setToken(value);
        setState("idle"); setError(null);
        window.history.replaceState(null, "", window.location.pathname);
      }
      setReady(true);
    }
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);
  async function confirm() {
    if (!token || state === "sending") return;
    setState("sending"); setError(null);
    try {
      const response = await fetch("/api/growth/newsletter/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      });
      const result = await response.json();
      if (activeToken.current !== token) return;
      if (!response.ok) throw new Error(result.error || "Please try again.");
      setState("confirmed"); setToken(null); activeToken.current = null;
    } catch (e) {
      if (activeToken.current !== token) return;
      setError(e instanceof Error ? e.message : tr("weCouldntConfirmYourEmailPleaseTry"));
      setState("idle");
    }
  }
  return <main id="main-content" className="flex min-h-screen items-center justify-center bg-muted/30 p-6">
    <section className="w-full max-w-md space-y-5 rounded-2xl border bg-background p-7 shadow-sm">
      <p className="text-sm font-semibold text-primary">OpenVPM</p>
      <h1 className="text-2xl font-semibold tracking-tight">{state === "confirmed" ? tr("youreOnTheList") : tr("wantToHearFromOpenVPM")}</h1>
      {state === "confirmed" ? <>
        <p role="status" className="text-muted-foreground">{tr("yourSubscriptionIsConfirmedExistingEmailPreferences")}</p>
        <a className="inline-flex rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground" href="https://demo.openvpm.com/login">{tr("exploreTheDemo")}</a>
        <p><a className="text-sm underline underline-offset-4" href="https://openvpm.com/clinic-fit">{tr("seeWhatsReadyToday")}</a></p>
      </> : <>
        <p className="text-muted-foreground">{tr("confirmForThreeShortGettingStartedNotes")}</p>
        {!ready ? <p role="status">{tr("loadingYourLink")}</p> : !token ? <p role="alert">{tr.rich("confirmationHelp", {
          updates: (chunks) => <a className="underline" href="https://openvpm.com/updates">{chunks}</a>,
        })}</p> :
          <button type="button" onClick={confirm} disabled={state === "sending"} className="w-full rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground disabled:opacity-50">{state === "sending" ? tr("confirming") : tr("confirmSubscription")}</button>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <p className="text-sm text-muted-foreground">{tr("didntRequestTheseUpdatesYouCanClose")}</p>
      </>}
    </section>
  </main>;
}
