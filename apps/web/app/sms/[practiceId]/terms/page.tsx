import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getPublicMessagingProgram } from "@/lib/messaging/public-program";

export default async function SmsTermsPage({
  params,
}: {
  params: Promise<{ practiceId: string }>;
}) {
  const tr = await getTranslations("appSmsPracticeIdTerms");
  const { practiceId } = await params;
  const program = await getPublicMessagingProgram(practiceId);
  if (!program) notFound();

  if (program.programKind === "staff_pilot") {
    const root = "/sms/" + encodeURIComponent(program.practiceId);
    return (
      <>
        <p className="font-medium text-primary">{program.displayName}</p>
        <h1>{tr("staffSMSPilotTerms")}</h1>
        <p>
          {tr("approvedStaffMayOptInToAutomated")}
        </p>
        <h2>{tr("enrollmentAndCharges")}</h2>
        <p>
          {tr.rich("enrollmentSteps", {
            disclosure: (chunks) => <Link href={root + "/opt-in"}>{chunks}</Link>,
          })}
        </p>
        <h2>{tr("stoppingMessagesAndGettingHelp")}</h2>
        <p>
          {tr("replySTOPToOptOutYouMay")}
        </p>
        <p><Link href={root + "/privacy"}>{tr("readTheSMSPrivacyPolicy")}</Link></p>
      </>
    );
  }

  return (
    <>
      <p className="font-medium text-primary">{program.displayName}</p>
      <h1>{tr("sMSTermsAndConditions")}</h1>
      <p>{tr("lastUpdatedAugust82026")}</p>

      <h2>{tr("program")}</h2>
      <p>
        {tr("byOptingInYouAuthorize")} {program.displayName} {tr("toSendVeterinaryServiceTextMessagesTo")}
      </p>

      <h2>{tr("consentAndFrequency")}</h2>
      <p>
        {tr("yourConsentIsOptionalAndIsNot")}
      </p>

      <h2>{tr("optOutAndHelp")}</h2>
      <ul>
        <li>{tr("replySTOPToCancelTextMessages")}</li>
        <li>{tr("replyHELPForHelp")}</li>
        <li>
          {tr("afterOptingOutYouMayReceiveOne")}
        </li>
      </ul>

      <h2>{tr("delivery")}</h2>
      <p>
        {tr("carriersAreNotLiableForDelayedOr")}
      </p>

      <h2>{tr("privacyAndContact")}</h2>
      <p>
        {tr("theClinicsSMSPrivacyPolicyExplainsHow")}{" "}
        {program.businessPhone ? (
          <>{tr("call")} {program.businessPhone}.</>
        ) : program.website ? (
          <>
            {tr.rich("clinicWebsite", {
              site: (chunks) => <a href={program.website ?? undefined}>{chunks}</a>,
            })}
          </>
        ) : (
          <>{tr("contact")} {program.displayName} {tr("directly")}</>
        )}
      </p>
    </>
  );
}
