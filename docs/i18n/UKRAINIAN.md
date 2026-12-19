# Ukrainian UI review

This local series builds on development at 5265d755add381044150c575352b3d71ebf03def and adapts the catalog proposal at ae43b2f4cfee77e3569c24df3dbfaab17bea7b11 (upstream PR 466). The UI uses next-intl with English fallback. The locale picker is available at practice sign-in and in the expanded staff sidebar. A saved NEXT_LOCALE cookie takes precedence over Accept-Language. Clinic currency, timezone, countries and workflow rules are independent.

## Review boundaries

The Ukrainian strings are AI-assisted drafts. Review all clinical, consent, privacy, billing and legal wording before live use. Server error messages, data supplied by the practice, generated PDFs, email templates, some dynamic labels, developer reference material and date formatting are outside the verified catalog coverage. Entering a localized vaccine name does not change validation rules. The existing special-case form still detects the English word Rabies. Do not rely on Ukrainian-only input to trigger that workflow.

Each branch builds on the previous branch. Compare a branch to its listed base with git diff BASE...BRANCH. For screens with two commits, the first extracts English and the second adds Ukrainian. The combined local preview is codex/uk-preview. Check each diff before publishing, refresh against the current upstream foundation, and resolve DCO sign-off with the contributor. These branches are local drafts.

## Branch order

The eight topic branches form a stack. The preview includes all eight and this review guide. Comparing every branch directly to development would include earlier topics. For example, use the following commands to inspect just the visit changes.

~~~bash
git diff --stat codex/uk-02-patients...codex/uk-03-visits
git log --reverse --oneline codex/uk-02-patients..codex/uk-03-visits
~~~

| Topic branch | Compare with | Commits | Scope |
| --- | --- | ---: | --- |
| codex/uk-01-foundation | development | 17 | Catalog, language selection, navigation, dashboard and search |
| codex/uk-02-patients | codex/uk-01-foundation | 20 | Clients, patient charts, history and duplicate review |
| codex/uk-03-visits | codex/uk-02-patients | 18 | Schedule, encounters, treatment plans, consent and Scribe |
| codex/uk-04-records | codex/uk-03-visits | 26 | Offline work, SOAP, prescriptions, vaccination and labs |
| codex/uk-05-operations | codex/uk-04-records | 32 | Reminders, forms, inbox, billing, inventory and reports |
| codex/uk-06-settings | codex/uk-05-operations | 50 | Account access, clinic setup, onboarding and settings |
| codex/uk-07-portal | codex/uk-06-settings | 50 | Client portal, booking, public forms, legal pages and API docs |
| codex/uk-08-admin | codex/uk-07-portal | 9 | Platform administration and cross-screen clinical tests |

For a single screen, use its commit range in the local uk-review.html file. These ranges refer to the original local commits. The review file is excluded from Git.

## Verification

From apps/web, run pnpm i18n:check, pnpm type-check and pnpm exec vitest run i18n. Check the offline bundle with node scripts/build-offline.mjs. Use synthetic data for UI checks. Confirm browser selection, English fallback, unchanged field values, keyboard and mobile rendering, plural forms and screen-reader labels.

## Route inventory

The inventory contains 77 page entry points. Several are wrappers or redirects. The 5928 English and Ukrainian catalog entries cover extracted copy only.

| App route | Main namespace or behavior | Branch |
| --- | --- | --- |
| /accept-invite | acceptInvite | codex/uk-06-settings |
| /demo-start | Via demoDemoWelcome | codex/uk-06-settings |
| /forgot-password | forgotPassword | codex/uk-06-settings |
| /login | login | codex/uk-06-settings |
| /register | Via registerRegisterForm | codex/uk-06-settings |
| /reset-password | resetPassword | codex/uk-06-settings |
| /start | Via buildBuildFlow | codex/uk-06-settings |
| /verify-email | verifyEmail | codex/uk-06-settings |
| / | dashboard | codex/uk-01-foundation |
| /admin | admin | codex/uk-08-admin |
| /agent | agent | codex/uk-05-operations |
| /billing | billing | codex/uk-05-operations |
| /billing/new | billingNew | codex/uk-05-operations |
| /care-reminders | careReminders | codex/uk-05-operations |
| /clients | clients | codex/uk-02-patients |
| /clients/[id] | clientsId | codex/uk-02-patients |
| /clients/[id]/edit | clientsIdEdit | codex/uk-02-patients |
| /clients/new | clientsNew | codex/uk-02-patients |
| /controlled-substances | controlledSubstances | codex/uk-04-records |
| /encounters/[appointmentId] | encountersAppointmentId | codex/uk-03-visits |
| /forms | forms | codex/uk-05-operations |
| /forms/[id] | formsId | codex/uk-05-operations |
| /forms/paper/[uploadId] | formsPaperUploadId | codex/uk-05-operations |
| /forms/submissions/[id] | formsSubmissionsId | codex/uk-05-operations |
| /inbox | inbox | codex/uk-05-operations |
| /inventory | inventory | codex/uk-05-operations |
| /lab-reports | labReports | codex/uk-04-records |
| /lab-results | labResults | codex/uk-04-records |
| /migration-archive | migrationArchive | codex/uk-05-operations |
| /onboarding | Redirect to dashboard | codex/uk-01-foundation |
| /patients | patients | codex/uk-02-patients |
| /patients/[id] | patientsId | codex/uk-02-patients |
| /patients/[id]/edit | patientsIdEdit | codex/uk-02-patients |
| /patients/duplicates | patientsDuplicates | codex/uk-02-patients |
| /patients/new | patientsNew | codex/uk-02-patients |
| /post-login | Session redirect | No page copy |
| /recalls | recalls | codex/uk-05-operations |
| /records | records | codex/uk-04-records |
| /records/new-soap/[patientId] | recordsNewSoapPatientId | codex/uk-04-records |
| /records/replace-soap/[patientId] | recordsReplaceSoapPatientId | codex/uk-04-records |
| /reports | reports | codex/uk-05-operations |
| /schedule | schedule | codex/uk-03-visits |
| /scribe | scribe | codex/uk-03-visits |
| /settings | settings | codex/uk-06-settings |
| /whiteboard | whiteboard | codex/uk-03-visits |
| /api-docs | appApiDocs | codex/uk-07-portal |
| /api-docs/ai | appApiDocsAi | codex/uk-07-portal |
| /book/[slug] | appBookSlug | codex/uk-07-portal |
| /capture/[token] | Via appCaptureTokenCaptureClient | codex/uk-07-portal |
| /email-preferences | appEmailPreferences | codex/uk-07-portal |
| /f/[link] | appFLink | codex/uk-07-portal |
| /feedback/nps | appFeedbackNps | codex/uk-07-portal |
| /feedback/stop-reason | appFeedbackStopReason | codex/uk-07-portal |
| /legal/privacy | appLegalPrivacy | codex/uk-07-portal |
| /legal/terms | appLegalTerms | codex/uk-07-portal |
| /newsletter/confirm | Via appNewsletterConfirmNewsletterConfirmation | codex/uk-07-portal |
| /portal | Via appPortalToken | codex/uk-07-portal |
| /portal/[token] | appPortalToken | codex/uk-07-portal |
| /portal/[token]/appointments | appPortalTokenAppointments | codex/uk-07-portal |
| /portal/[token]/book | appPortalTokenBook | codex/uk-07-portal |
| /portal/[token]/invoices | appPortalTokenInvoices | codex/uk-07-portal |
| /portal/[token]/messages | appPortalTokenMessages | codex/uk-07-portal |
| /portal/[token]/pets/[petId] | appPortalTokenPetsPetId | codex/uk-07-portal |
| /portal/access/[token] | appPortalAccessToken | codex/uk-07-portal |
| /portal/appointments | Via appPortalTokenAppointments | codex/uk-07-portal |
| /portal/book | Via appPortalTokenBook | codex/uk-07-portal |
| /portal/invoices | Via appPortalTokenInvoices | codex/uk-07-portal |
| /portal/messages | Via appPortalTokenMessages | codex/uk-07-portal |
| /portal/pets/[petId] | Via appPortalTokenPetsPetId | codex/uk-07-portal |
| /print/forms/[id] | appPrintFormsId | codex/uk-07-portal |
| /scribe-capture/[token] | Via appScribeCaptureTokenScribeCaptureClient | codex/uk-07-portal |
| /sign/[token] | Via appSignTokenSignClient | codex/uk-07-portal |
| /sms/[practiceId] | appSmsPracticeId | codex/uk-07-portal |
| /sms/[practiceId]/opt-in | appSmsPracticeIdOptIn | codex/uk-07-portal |
| /sms/[practiceId]/privacy | appSmsPracticeIdPrivacy | codex/uk-07-portal |
| /sms/[practiceId]/terms | appSmsPracticeIdTerms | codex/uk-07-portal |
| /treatment-plan/[token] | Via appTreatmentPlanTokenTreatmentPlanDecision | codex/uk-07-portal |
