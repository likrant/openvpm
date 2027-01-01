import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getPublicMessagingProgram } from "@/lib/messaging/public-program";
import { SMS_CONSENT_DISCLOSURE } from "@/lib/messaging/consent";
import { staffPilotConsentDisclosure } from "@/lib/messaging/staff-pilot-disclosure";

export default async function SmsOptInPage({
  params,
}: {
  params: Promise<{ practiceId: string }>;
}) {
  const tr = await getTranslations("appSmsPracticeIdOptIn");
  const { practiceId } = await params;
  const program = await getPublicMessagingProgram(practiceId);
  if (!program) notFound();

  if (program.programKind === "staff_pilot") {
    const root = "/sms/" + encodeURIComponent(program.practiceId);
    return (
      <>
        <p className="font-medium text-primary">{program.displayName}</p>
        <h1>{tr("staffSMSEnrollment")}</h1>
        <p>{tr("onlyApprovedStaffCanParticipate")}</p>
        {!program.enrollmentOpen && (
          <p>
            <strong>{tr("staffEnrollmentIsClosed")}</strong>{" "}
            {program.senderE164
              ? <>{tr("theDedicatedPilotNumberIs")} {program.senderE164}.</>
              : tr("theDedicatedPilotNumberIsUnavailable")}
          </p>
        )}
        <h2>{tr("consentDisclosure")}</h2>
        <blockquote className="rounded-lg border border-border bg-card p-5">
          {staffPilotConsentDisclosure(program.displayName, program.senderE164).snapshot}
        </blockquote>
        {program.enrollmentOpen && program.senderE164 && (
          <p>
            {tr.rich("smsConsent", {
              strong: (chunks) => <strong>{chunks}</strong>,
              phone: program.senderE164,
            })}
          </p>
        )}
        <p>
          <Link href={root + "/terms"}>{tr("sMSTermsAndConditions")}</Link>
          {" · "}
          <Link href={root + "/privacy"}>{tr("sMSPrivacyPolicy")}</Link>
        </p>
      </>
    );
  }

  return (
    <>
      <p className="font-medium text-primary">{program.displayName}</p>
      <h1>{tr("howSMSConsentIsCollected")}</h1>
      <p>{tr("lastUpdatedAugust82026")}</p>

      <p>
        {tr("clientsMayOptInDuringPhoneOr")}
      </p>

      <h2>{tr("disclosureShownOrReadToClients")}</h2>
      <blockquote className="rounded-lg border border-border bg-card p-5 text-base leading-7 text-foreground shadow-sm">
        {SMS_CONSENT_DISCLOSURE.snapshot}
      </blockquote>

      <h2>{tr("evidenceRetained")}</h2>
      <p>
        {tr("openVPMRecordsTheConsentChoiceDateAnd")}
      </p>
    </>
  );
}
