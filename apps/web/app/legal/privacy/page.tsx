import { useTranslations } from "next-intl";
export const metadata = {
  title: "Privacy Policy - OpenVPM",
};

export default function PrivacyPage() {
  const tr = useTranslations("appLegalPrivacy");
  return (
    <>
      <h1>{tr("privacyPolicy")}</h1>
      <p>{tr("lastUpdatedNovember292026")}</p>

      <p>
        {tr("thisPolicyExplainsWhatOpenVPMCloudAnd")}
      </p>

      <h2>{tr("whatWeCollect")}</h2>
      <ul>
        <li>
          {tr.rich("accountDataDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("practiceRecordsDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("billingDataDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("activityTimesDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("serviceLogsDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("emailPreferenceDataDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("websiteAndProductAnalyticsDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("anonymousJourneyIdDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          <strong>Demo visitors:</strong> choose a role to explore a shared
          clinic with sample data. No email is required. We use a signed
          access cookie and limit requests to prevent abuse. If you previously
          provided an email at demo entry, you may still receive the follow-up
          emails described at the time. Each includes an unsubscribe link.
        </li>
        <li>
          {tr.rich("scribeRecordingsDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
      </ul>

      <h2>{tr("selfHostedInstallations")}</h2>
      <p>
        {tr.rich("telemetryPolicy", {
          em: (chunks) => <em>{chunks}</em>,
          docs: (chunks) => <a href="https://github.com/evangauer/openvpm/blob/main/docs/telemetry.md">{chunks}</a>,
        })}
      </p>

      <h2>{tr("howWeUseData")}</h2>
      <ul>
        <li>{tr("toProvideSecureAndImproveTheService")}</li>
        <li>
          {tr("toSendMessagesYouAskUsTo")}
        </li>
        <li>
          {tr("toPowerOptionalAIFeaturesIncludingThe")}
        </li>
        <li>
          {tr("toUnderstandHowOpenVPMIsUsedHow")}
        </li>
        <li>{tr("weDoNotSellPersonalDataWe")}</li>
      </ul>

      <h2>{tr("whoHelpsUsRunTheService")}</h2>
      <p>
        {tr("weUseASmallSetOfService")}
      </p>
      <ul>
        <li>
          {tr.rich("hostingAndWebAnalyticsDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("databaseDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("fileStorageDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("paymentsDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("emailDeliveryDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("textMessagesDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
        <li>
          {tr.rich("aIFeaturesDescription", { strong: (chunks) => <strong>{chunks}</strong> })}
        </li>
      </ul>

      <h2>{tr("retentionAndDeletion")}</h2>
      <ul>
        <li>
          {tr("practiceRecordsStayAsLongAsYour")}
        </li>
        <li>
          {tr("youCanExportEverythingAtAnyTime")}
        </li>
        <li>
          {tr("weRetainEmailOptOutAndDelivery")}
        </li>
      </ul>

      <h2>{tr("security")}</h2>
      <p>
        {tr("dataIsEncryptedInTransitAccessIs")}
      </p>

      <h2>{tr("cookiesAndBrowserStorage")}</h2>
      <p>
        {tr("weUseOnlyTheCookiesNeededFor")}
      </p>

      <h2>{tr("yourChoices")}</h2>
      <ul>
        <li>{tr("exportYourDataAtAnyTime")}</li>
        <li>{tr("requestDeletionOfYourAccountAndData")}</li>
        <li>
          {tr("turnOptionalOpenVPMProductTrialResearchAnd")}
        </li>
        <li>
          {tr("clearThisSitesDataInYourBrowser")}
        </li>
        <li>
          {tr.rich("telemetryChoice", { code: (chunks) => <code>{chunks}</code> })}
        </li>
        <li>
          {tr("petOwnersYourVetsPracticeControlsYour")}
        </li>
      </ul>

      <h2>{tr("changesAndContact")}</h2>
      <p>
        {tr("ifWeChangeThisPolicyInA")}
      </p>
    </>
  );
}
