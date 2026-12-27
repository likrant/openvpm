# Historical pilot checks and implementation notes

These observations describe earlier pilot builds. Repeat checks against the current branch before release.

## Test protocol (synthetic data only)

Record date, tested commit/image, language, role, browser/device, result and a non-sensitive error category. Do not paste real names, patient records, scans, transcripts, credentials, or raw provider errors into this log.

1. **Access:** Admin and veterinarian can open the control; other roles cannot call the preparation endpoint. Disabled Scribe, unavailable model, billing limits and recovery hold are enforced on the server. Confirm a direct forged request is rejected.
2. **Navigation and accessibility:** Open/close on desktop and a phone-sized viewport; verify the control does not block critical actions; keyboard/focus and screen-reader labels; navigation retains the chat; refresh loses chat/attachments but restores a reviewed registration plan. Avoid recording if a screen reader cannot identify the live microphone state.
3. **Text/corrections:** Ask to draft a fictional owner/pet, then correct `Мос` to `Мокс` in Russian and Ukrainian. Review the revised proposal and check that omitted values remain unknown and approximate age is not turned into a birth date. Check unrelated corrections do not silently change other values.
4. **Microphone:** Consent before recording; start, stop, denied permission, silence, queued parts, retry after a failed part, and navigation with recording active. Confirm no automatic submission and no audio silently lost on failure.
5. **Documents:** Use fictional JPEG, PNG and PDF, multiple files, rotated/blurry/handwritten pages, unreadable fields and conflicting pages. Try oversized, spoofed, malformed and unsupported uploads. Confirm unknown values are flagged, files are sent only upon submission, and file content cannot issue instructions to the model.
6. **Security:** Direct endpoint access under unauthorized roles; cross-clinic attempts; prompt injection in messages and documents; forged model actions; rate limit; no transcript/audio/image content in logs or generic audits. No chart changes before explicit registration or document-import confirmation.
7. **Paper intake:** Configure a matching fictional form, upload a scan, verify each result against the image, save to inbox, and file after choosing identities. Check handwritten Ukrainian/Russian, dates, phone and non-US addresses; report any truncation or incorrect normalization.
8. **Failures:** Provider timeout, malformed output, offline connection, refresh or browser close during draft, lost confirmation response, repeated clicks. Check that the UI reports uncertainty and never claims an action was completed when it was not.

## Results

Add one dated entry for each actual run, including failed or partially completed cases. An automated pass does not replace a real browser, microphone, camera, Gemini and synthetic document end-to-end check.

- 2026-12-19, integration-based feature branch before first commit: 124 focused Vitest tests passed (assistant, Scribe and Agent), including mocked server-role, forged-action and invalid-file checks. Localization key check passed for all four translated catalogs. Live Gemini, camera, microphone and database registration were not covered by this automated run.

- 2026-12-19, image built from a9aae3d4: browser with a 390 px viewport and Ukrainian locale signed in as the synthetic admin; a synthetic PNG was submitted without stating the pet name in the text, Gemini returned that name, and a text correction updated the proposal. A simulated browser microphone started and stopped. No real microphone, clinical data or registration write was tested. The subsequent action-selection change needs its own live retest.

- 2026-12-19, image bb906bd4: a Ukrainian mobile-width Chrome test with a synthetic PNG returned the pet name from the image, accepted a correction, and proposed only patient creation when the owner was described as existing. A generated speech WAV sent through Chrome's fake microphone was transcribed. No physical phone, camera or microphone, real clinical data, persistent draft or registration write was tested. The case checked one model response and does not establish accuracy or reliability.

- 2026-12-19: isolated PostgreSQL with restricted app role passed atomic registration, concurrent confirmation and replay, explicit duplicate acknowledgement, changed-match rejection, owner/patient validation, cross-clinic and cross-user denial, rollback with no webhook, Ukrainian search, and expiry cleanup. Schema drift, exact migration conformance and RLS checks passed. Browser tests on a separate synthetic seeded database passed creation of new client and patient, existing-client selection, draft recovery after refresh, duplicate warning, selection of an existing patient, mobile layout and POST-only search. No real patient records were created in these tests.

- 2026-12-19: 214 focused tests passed and one was skipped; all four localization catalogs passed. A broader migration test run had two failures in untouched older migrations: one expects LF in a CRLF Windows checkout, the other expects SQL text that differs from the existing migration. These are not claimed as passes. Nine owner-authorized real photographs were sent to Gemini; one structured run classified all nine into the expected broad document type. The extracted handwriting and clinical values remain unverified and are kept only in the ignored private photo directory.

- 2026-12-19: one owner-authorized three-photo Gemini run returned the expected three broad categories and file numbers. The server-side multi-document guard removed combined client and patient identity and requires separate human review. This does not verify handwriting, source attribution within a page, laboratory values or clinical correctness.

## Document persistence: implementation investigation

Investigation baseline: `upstream/development` local ref `675a9ad2ed3a9aef6d3b3b2eeef37e25b2b9175d`, assistant branch `ba84076a`. This is a source review, not a completed import implementation.

- `records.createLabResult` is an existing role-protected, operation-ID-idempotent clinical path with an event ledger. Its completed result sets `completedAt` to the current time; that timestamp is not the date of a historical paper analysis. The current schema stores numeric low/high reference bounds, so free-text ranges must not be silently discarded or guessed. Result values and units also have length limits. Review the date and source presentation before routing historical results through this path.
- `records.createSoapNote` requires a patient and appointment and creates a finalized SOAP note. Do not select or create an encounter implicitly and do not claim a historical consultation occurred today. `patientNotes.create` is an existing idempotent and audited chart-note path for a selected patient, but it does not itself preserve a source document or its historical date as structured fields.
- The current assistant result is a proposal only. The client must explicitly associate each source document with a patient and edit and review the exact intended entries. Different documents can belong to different patients. Do not infer identity or execute document instructions. An unclassified document needs an explicit destination or must remain unfiled.
- Implement durable, actor- and tenant-scoped reviewed drafts, expiry and recovery; verify current role and patient identity again on confirmation. Use stable operation IDs, transactional or explicitly recoverable partial progress, content-free audit, and the same domain operations as the existing application. Show completed and failed actions truthfully after retries. Keep originals and extracted values out of logs and Git.
- Synthetic end-to-end coverage must include historical dates, handwritten uncertainty, nonnumeric reference text and long values, multiple patients, changed/deleted patient and permissions, cross-tenant access, repeated/concurrent confirmation, rollback/recovery, and visibility in the correct chart section. Do not claim real clinical accuracy based on these tests.

Owner decision: use the current date as the application entry date. If a date is legible on a source document, retain it verbatim as source information; do not infer, normalize or present the entry date as the date of the original examination. Current implementation uses the OpenVPM entry timestamp and keeps the source date in the chart note.

- Document import validation: isolated restricted-role PostgreSQL covered access and tenant denial, patient changes, concurrent replay, rollback and retry; lab and consultation destinations were checked. A synthetic browser session with a mocked model response checked patient selection, reviewed text, refresh recovery and confirmation. The original image is not attached. Tests do not establish OCR accuracy or physical camera behavior.
