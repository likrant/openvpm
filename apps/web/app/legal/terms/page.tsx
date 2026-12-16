import { useTranslations } from "next-intl";
export const metadata = {
  title: "Terms of Service - OpenVPM",
};

export default function TermsPage() {
  const tr = useTranslations("appLegalTerms");
  return (
    <>
      <h1>{tr("termsOfService")}</h1>
      <p>{tr("lastUpdatedJuly72026")}</p>

      <p>
        {tr("theseTermsCoverOpenVPMCloudTheHosted")}
      </p>

      <h2>{tr("whatOpenVPMIs")}</h2>
      <p>
        {tr("openVPMIsPracticeManagementSoftwareForVeterinary")}
      </p>

      <h2>{tr("yourAccount")}</h2>
      <ul>
        <li>{tr("youMustGiveAccurateInformationWhenYou")}</li>
        <li>
          {tr("youAreResponsibleForWhatHappensUnder")}
        </li>
        <li>{tr("youMustBeAuthorizedToActFor")}</li>
      </ul>

      <h2>{tr("yourDataBelongsToYou")}</h2>
      <p>
        {tr("yourPracticesRecordsAreYoursYouCan")}
      </p>

      <h2>{tr("feesAndTrials")}</h2>
      <ul>
        <li>
          {tr("newPracticesGetAFreeTrialWe")}
        </li>
        <li>
          {tr("paidPlansAreBilledThroughStripeAt")}
        </li>
        <li>
          {tr("paymentsYourClientsMakeToYourPractice")}
        </li>
      </ul>

      <h2>{tr("acceptableUse")}</h2>
      <ul>
        <li>{tr("followTheLawsThatApplyToYou")}</li>
        <li>{tr("doNotTryToBreakOverloadOr")}</li>
        <li>{tr("doNotUseTheServiceToStore")}</li>
      </ul>

      <h2>{tr("messaging")}</h2>
      <p>
        {tr("openVPMSendsTextsAndEmailsOnYour")}
      </p>

      <h2>{tr("availabilityAndSupport")}</h2>
      <p>
        {tr("weWorkHardToKeepOpenVPMAvailable")}
      </p>

      <h2>{tr("endingService")}</h2>
      <p>
        {tr("youCanCancelAtAnyTimeAfter")}
      </p>

      <h2>{tr("disclaimersAndLiability")}</h2>
      <p>
        {tr("theServiceIsProvidedAsIsTo")}
      </p>

      <h2>{tr("changes")}</h2>
      <p>
        {tr("weMayUpdateTheseTermsIfA")}
      </p>

      <h2>{tr("contactAndGoverningLaw")}</h2>
      <p>
        {tr("questionsEmailHelloOpenvpmComTheseTerms")}
      </p>
    </>
  );
}
