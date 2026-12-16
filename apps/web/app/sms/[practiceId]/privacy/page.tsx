import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { getPublicMessagingProgram } from "@/lib/messaging/public-program";

export default async function SmsPrivacyPage({
  params,
}: {
  params: Promise<{ practiceId: string }>;
}) {
  const tr = await getTranslations("appSmsPracticeIdPrivacy");
  const { practiceId } = await params;
  const program = await getPublicMessagingProgram(practiceId);
  if (!program) notFound();

  if (program.programKind === "staff_pilot") {
    return (
      <>
        <p className="font-medium text-primary">{program.displayName}</p>
        <h1>{tr("staffSMSPilotPrivacyPolicy")}</h1>
        <p>
          {program.displayName} {tr("usesApprovedStaffMobileNumbersMessageContents")}
        </p>
        <h2>{tr("useAndSharing")}</h2>
        <p>
          {tr("openVPMMessagingProvidersAndCarriersProcessThe")}
        </p>
        <h2>{tr("yourChoices")}</h2>
        <p>
          {tr("replySTOPToEndMessagesOrHELP")}
        </p>
      </>
    );
  }

  return (
    <>
      <p className="font-medium text-primary">{program.displayName}</p>
      <h1>{tr("sMSPrivacyPolicy")}</h1>
      <p>{tr("lastUpdatedAugust82026")}</p>

      <p>
        {tr("thisPolicyAppliesToTextMessagesSent")} {program.displayName}{" "}
        {tr("throughOpenVPMTheClinicControlsItsClient")}
      </p>

      <h2>{tr("informationUsedForTexting")}</h2>
      <p>
        {tr("theClinicMayUseYourNameMobile")}
      </p>

      <h2>{tr("howInformationIsUsed")}</h2>
      <ul>
        <li>{tr("sendAppointmentRemindersAndScheduleUpdates")}</li>
        <li>{tr("sendVaccinationCarePrescriptionAndFollowUp")}</li>
        <li>{tr("answerClientQuestionsAndRecordMessagingPreferences")}</li>
        <li>{tr("secureTroubleshootAndDocumentTheMessagingService")}</li>
      </ul>

      <h2>{tr("noSaleOrPromotionalSharing")}</h2>
      <p>
        {tr("theClinicAndOpenVPMDoNotSell")}
      </p>
      <p>
        {tr("informationMayBeProcessedByOpenVPMsInfrastructure")}
      </p>

      <h2>{tr("retentionAndSecurity")}</h2>
      <p>
        {tr("consentMessageAndOptOutRecordsAre")}
      </p>

      <h2>{tr("yourChoices")}</h2>
      <p>
        {tr("replySTOPToStopTextMessagesOr")}
      </p>

      <h2>{tr("contact")}</h2>
      <p>
        {program.businessPhone ? (
          <>{tr("call")} {program.businessPhone} {tr("withPrivacyOrMessagingQuestions")}</>
        ) : program.website ? (
          <>
            {tr.rich("clinicWebsite", {
              site: (chunks) => <a href={program.website ?? undefined}>{chunks}</a>,
            })}
          </>
        ) : (
          <>{tr("contact")} {program.displayName} {tr("directlyWithQuestions")}</>
        )}
      </p>
    </>
  );
}
