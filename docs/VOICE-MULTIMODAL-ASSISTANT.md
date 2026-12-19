# Voice and document assistant: development and test log

This branch was created from `custom/development` at `270ab3d6675cffd86ce28d93b21f8000a0e2f52d` at the owner's request. It therefore includes localization, local filesystem storage and Scribe; it is an integration-based feature branch, not an independently reviewable upstream-only feature. Keep upstream updates in the parent features and deliberately integrate their updates here.

## First slice and boundaries

The floating assistant is available in the authenticated dashboard to administrators and veterinarians. It uses the clinic's existing Scribe and agent/provider gates. Text, a browser microphone, camera/file chooser and up to three JPEG, PNG or PDF files can contribute to one AI proposal. The proposal is schema-validated on the server and the server advertises `preview_only`: there is no model-driven database write. The user can add text or voice corrections. Information remains in browser memory until a request, is sent to the configured AI provider, and is not retained by this assistant across refresh or logout. The existing paper forms workflow stores its own uploads separately.

The assistant does **not** yet search for duplicate patients, select existing identities, preserve a durable draft, execute a confirmed registration, or perform arbitrary Agent tools. Do not present its preview as a saved record. The link to Forms is a manual handoff and does not transfer the proposal. The existing paper intake can read a scan into an already configured matching form, show it beside editable answers, and then file it to existing/new clients and patients. It is not yet a multi-file conversational import; its date/address and choice normalization must be evaluated against Ukrainian clinic cards. This corrects the earlier review that overlooked paper-form intake.

Before enabling writes, implement and test backend authorization for each supported action; exact-revision clinician confirmation; explicit duplicate/identity choice; durable draft and operation state; atomic or safely recoverable create/link; replay and stale-confirmation protection; audit without transcript, files or medical content; and checked error recovery after a lost response. Reuse existing OpenVPM validation and operations; never trust a model-supplied role or identifier. No direct writes from an external integration to OpenVPM tables.

## Test protocol (synthetic data only)

Record date, tested commit/image, language, role, browser/device, result and a non-sensitive error category. Do not paste real names, patient records, scans, transcripts, credentials, or raw provider errors into this log.

1. **Access:** Admin and veterinarian can open the control; other roles cannot call the preparation endpoint. Disabled Scribe, unavailable model, billing limits and recovery hold are enforced on the server. Confirm a direct forged request is rejected.
2. **Navigation and accessibility:** Open/close on desktop and a phone-sized viewport; verify the control does not block critical actions; keyboard/focus and screen-reader labels; navigation retains an in-memory draft, refresh loses it and is clearly understood. Avoid recording if a screen reader cannot identify the live microphone state.
3. **Text/corrections:** Ask to draft a fictional owner/pet, then correct `Мос` to `Мокс` in Russian and Ukrainian. Review the revised proposal and check that omitted values remain unknown and approximate age is not turned into a birth date. Check unrelated corrections do not silently change other values.
4. **Microphone:** Consent before recording; start, stop, denied permission, silence, queued parts, retry after a failed part, and navigation with recording active. Confirm no automatic submission and no audio silently lost on failure.
5. **Documents:** Use fictional JPEG, PNG and PDF, multiple files, rotated/blurry/handwritten pages, unreadable fields and conflicting pages. Try oversized, spoofed, malformed and unsupported uploads. Confirm unknown values are flagged, files are sent only upon submission, and file content cannot issue instructions to the model.
6. **Security:** Direct endpoint access under unauthorized roles; cross-clinic attempts; prompt injection in messages and documents; forged model actions; rate limit; no transcript/audio/image content in logs or generic audits. No database changes before approved write support is explicitly implemented.
7. **Paper intake:** Configure a matching fictional form, upload a scan, verify each result against the image, save to inbox, and file after choosing identities. Check handwritten Ukrainian/Russian, dates, phone and non-US addresses; report any truncation or incorrect normalization.
8. **Failures:** Provider timeout, malformed output, offline connection, refresh or browser close during draft, lost confirmation response, repeated clicks. Check that the UI reports uncertainty and never claims an action was completed when it was not.

## Results

Add one dated entry for each actual run, including failed or partially completed cases. An automated pass does not replace a real browser, microphone, camera, Gemini and synthetic document end-to-end check.

- 2026-12-19, integration-based feature branch before first commit: 124 focused Vitest tests passed (assistant, Scribe and Agent), including mocked server-role, forged-action and invalid-file checks. Localization key check passed for all four translated catalogs. Live Gemini, camera, microphone and database registration were not covered by this automated run.

- 2026-12-19, image built from a9aae3d4: browser with a 390 px viewport and Ukrainian locale signed in as the synthetic admin; a synthetic PNG was submitted without stating the pet name in the text, Gemini returned that name, and a text correction updated the proposal. A simulated browser microphone started and stopped. No real microphone, clinical data or registration write was tested. The subsequent action-selection change needs its own live retest.

- 2026-12-19, image bb906bd4: a Ukrainian mobile-width Chrome test with a synthetic PNG returned the pet name from the image, accepted a correction, and proposed only patient creation when the owner was described as existing. A generated speech WAV sent through Chrome's fake microphone was transcribed. No physical phone, camera or microphone, real clinical data, persistent draft or registration write was tested. The case checked one model response and does not establish accuracy or reliability.
