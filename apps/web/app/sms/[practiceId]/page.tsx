import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPublicMessagingProgram } from "@/lib/messaging/public-program";

export default async function SmsProgramPage({
  params,
}: {
  params: Promise<{ practiceId: string }>;
}) {
  const tr = await getTranslations("appSmsPracticeId");
  const { practiceId } = await params;
  const program = await getPublicMessagingProgram(practiceId);
  if (!program) notFound();
  const root = "/sms/" + encodeURIComponent(program.practiceId);

  if (program.programKind === "staff_pilot") {
    return (
      <>
        <h1>{program.displayName} {tr("staffSMSPilot")}</h1>
        <p>
          {tr("approvedStaffCanReceiveStatusNotificationsAbout")}
        </p>
        <ul>
          <li><Link href={root + "/opt-in"}>{tr("readTheStaffOptInDisclosure")}</Link></li>
          <li><Link href={root + "/privacy"}>{tr("sMSPrivacyPolicy")}</Link></li>
          <li><Link href={root + "/terms"}>{tr("sMSTermsAndConditions")}</Link></li>
        </ul>
        <p>{tr("replySTOPToEndMessagesOrHELP")}</p>
      </>
    );
  }

  return (
    <>
      <p className="font-medium text-primary">{tr("clinicTextMessaging")}</p>
      <h1>{program.displayName}</h1>
      <p>
        {program.displayName} {tr("mayUseOpenVPMToSendRequestedVeterinary")}
      </p>

      <h2>{tr("yourChoice")}</h2>
      <p>
        {tr("textMessagingIsOptionalTheClinicRecords")}
      </p>

      <h2>{tr("manageMessages")}</h2>
      <ul>
        <li>{tr("replySTOPAtAnyTimeToStop")}</li>
        <li>{tr("replyHELPForHelpWithTheMessaging")}</li>
        <li>
          {tr("youMayOptBackInLaterBy")}
        </li>
      </ul>

      <h2>{tr("programDetails")}</h2>
      <ul>
        <li>
          <Link href={root + "/opt-in"}>{tr("howConsentIsCollected")}</Link>
        </li>
        <li>
          <Link href={root + "/privacy"}>{tr("sMSPrivacyPolicy")}</Link>
        </li>
        <li>
          <Link href={root + "/terms"}>{tr("sMSTermsAndConditions")}</Link>
        </li>
      </ul>

      <h2>{tr("contactTheClinic")}</h2>
      <p>
        {program.businessPhone ? (
          <>{tr("call")} {program.businessPhone} {tr("forHelp")}</>
        ) : program.website ? (
          <>
            {tr.rich("clinicWebsite", {
              site: (chunks) => <a href={program.website ?? undefined}>{chunks}</a>,
            })}
          </>
        ) : (
          <>{tr("contactTheClinicDirectlyForHelp")}</>
        )}
      </p>

      <p>{tr("lastUpdatedAugust82026")}</p>
    </>
  );
}
