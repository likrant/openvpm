# Assistant workspace foundation (#37)

## Reviewed documents and lab results (#43)

Each task reviews one original. Multiple fields from that original share a decision within the current task revision. Another task can use the same scan independently. Select the patient, optionally choose an active exam, and review the transcription against the source. Extraction writes only reviewed chart data. Attachment copies the verified bytes into managed storage. Reference links an existing verified document for this patient. With a staged source, the reference must match its digest. An undecided task cannot execute.

On explicit approval of an attachment, call assistantActions.reserveImport then confirm with the same ticket. Retry both calls with that ticket after an interrupted write. A pending manifest is invisible to chart readers. A new review, withdrawal or expiry releases unused reservations for storage cleanup. The upload receipt uses sequence 2 and its own key. The chart receipt uses sequence 1 and retains the note, lab and file IDs, source date, title, references and result signature. Identical originals must be referenced instead of uploaded again. Matching values require separate acknowledgement.

The staff report query projects completed receipts for active patient notes within the authenticated practice. It does not read chat content or staging paths. Test assistant-import.integration.test.ts with the isolated database described under #38.

## Registration and visits (#42)

Switching between a new and an existing record increments the task revision and invalidates dependent reviews. Search results and the last confirmed thread IDs are suggestions. Explicitly select a record and review its current details. Only verified native results bind a dependency. Changing the selected patient clears the previous appointment. Completed owner and patient cards commit separately. Rejecting a later task never deletes a previously approved record.

Client edits support first name, last name and phone. Patient edits support name, breed and species. Blank fields are omitted. Confirmation checks current ownership, duplicate candidates and native row versions again. Registration sources marked undecided become extraction-only for that revision. Other uses of the same file remain independent.

Booking uses the clinic timezone, active location and unassigned capacity from appointments.availableSlots. The server checks availability under the native scheduling lock before creation. To start a visit, select a matching appointment from appointments.listByPatient. Check-in and starting the examination each require a separate reviewed action. A missing receipt never authorizes a replay. Nested native mutations share the outer transaction and defer audit dispatch and webhooks until commit.

## Staff workspace (#41)

Open Assistant workspace from the floating shortcut or visit /assistant. Start explicitly or choose an active conversation. The URL contains only the thread UUID. Reload reads the ordered timeline, current task sources, operations and attachment metadata. It never submits drafts, replays writes or sends a provider request. Unsent input and local review forms are not persisted. Reopen review after a reload.

Select Correct task before typing or dictating a replacement. Review the transcript before sending. Apply draft changes only after checking the diff and affected tasks. Reject, defer and resume check both the thread and task versions. They revise pending dependents and clear previous approvals. Attachments open on demand. File promotion follows in #43. Check result reconciles a server receipt without re-execution.

Run workspace-ui.test.ts and the isolated #38–40 integration suite. Verify navigation, narrow layouts, linked sources and reload with synthetic data before cutover.

## Reviewed execution (#40)

Use assistantActions.preview with threadId, taskId, revision and an explicit command. The first handlers accept client.find and patient.find with a selected native ID, or client.create and patient.create with validated form values. A find verifies a selected record. It never picks a search result. All other commands are rejected. Opening a native form or returning from one supplies no proof of creation. Only a native return ID checked against the practice and reviewed fields can finish creation.

Display the normalized command, current record, evidence, uncertainty and possible duplicates. Ask the clinician to review them and explicitly acknowledge matches. Send the returned ticket to confirm with reviewed and acknowledgeMatches. A new preview replaces the ticket. Tickets expire after ten minutes or earlier with the task. Re-preview after an edit, permission change, file expiry or conflict. Never pass model output directly to confirm.

Each current command has one database effect at sequence 1. Its reservation, claim, native operation, audit, task output and receipt commit together. Native webhook scheduling stays on the outer post-commit queue. The receipt covers the database change, not external webhook delivery. Additional independently retryable effects need separate sequence numbers and keys. External storage and booking handlers must supply their own authoritative reconciliation before enabling writes.

After a lost response use status or unresolved without dispatching writes. Use reconcile with the original ticket to check receipt evidence. An uncommitted transaction has no durable write. Retry only after explicit user action with the original ticket. A reconciling operation without a server-recorded entity ID stays blocked. Never infer success from name or phone, auto-retry on page load or reverse a completed action.

Run assistant-actions.integration.test.ts only against the isolated disposable database described in #38. It injects a temporary receipt constraint failure, holds a competing native row lock, changes synthetic permissions and simulates incomplete receipts. It mocks outbound webhooks.

## Planning and review (#39)

Use assistantPlanner.start and receive before uploading files or sending audio to Scribe. Reserve an empty voice event first and fill it exactly once via transcript. Call propose after uploads finish. Reload with get and order by message sequence, placing delayed results at their parent event. Each plan uses only evidence from that turn. File quotes and page numbers are model claims requiring manual review. The planner cites numbered lines. The server resolves them to original text before storing the proposal. Only numbered text references are accepted. Literal transcript quotes are rejected. Text locators are zero-based UTF-16 offsets with an exclusive end.

Show the entire replacement draft and its affected tasks before calling applyChange with the reviewed thread revision, proposal ID and zero-based change index. Corrections and withdrawals require an explicit selectedId. They never authorize clinical writes. Only unambiguous dependencies within a new batch are suggested. Check verified output IDs and subject identity at execution. Threads expire after 30 days and new drafts after at most 24 hours. Test the planner with the same isolated database as #38 and mocked provider responses.

## Private attachments (#38)

For staff with agent access, create a user message.received event in an active thread first. Call assistantArtifacts.reserve with threadId, eventId, ordinal (1–3), mimeType, sizeBytes and checksumSha256. Commit before calling upload with threadId, id and base64 bytes. Retry the same reservation after interruption. A replacement needs a new message. Use list and preview after reload. Only render previews in isolated viewers. No storage keys or permanent file URLs are returned.

Use a private S3 bucket or private filesystem root. Keep the provider, bucket and mount stable until staging is drained. The assistant-staging/ namespace is excluded from clinical uploads. Limit each actor to 60 outstanding objects and 64 MiB total, each object to 3 MiB and 24 hours or the earlier message/thread expiry. Expiration immediately prevents reads. Schedule the existing rate-limit-cleanup cron for physical removal. Active sources and unresolved operations defer deletion. Promotion must lock the artifact before binding or reserving work, recheck status and expiry, and copy verified bytes to a distinct managed key. Never reuse the staging key in the chart.

Integration test assistant-artifacts.integration.test.ts requires ASSISTANT_ARTIFACT_TEST=1 and a disposable migrated artifacts_test on loopback port 64807 with RLS, POSTGRES_PASSWORD and OPENPIMS_APP_DB_PASSWORD. The S3 fixture exercises the SDK against loopback only.

## Schema prerequisites

The seven assistant tables are additive. Compatibility routes for native views and prior reports retain their legacy tables. No legacy data is copied. The new proposal path creates independent tasks under a thread lock. Supply server-owned schemas and the authenticated staff context. Call lockedThread inside a protected procedure for existing threads. Set transaction-local app.assistant_actor_id from the authenticated user before thread creation or listing. Keep explicit ownership predicates even with RLS. Never use a database owner for application requests.

Review the journal against the target environment first. The upstream journal through 0127 is identical on all branches. Fork migration 0128 creates the seven workspace tables and three compatibility tables still used by legacy routes. It includes their tenant policies and workspace triggers. No license migration or transfer is included. Before upgrading an existing deployment, run db:migrations:conformance in prefix mode. Stop on any mismatch. The SQL guard also rejects known earlier fork timestamps. Never edit ledger entries to force a match. Test the journal on disposable PostgreSQL 16, install db:rls, then run packages/db/test-assistant-workspace.sql as owner with ON_ERROR_STOP. The test switches to openpims_app and rolls back synthetic fixtures.

## Rollback

Before a live rollout verify a restorable backup, RLS and the migration ledger. Roll back the application to the prior compatible image with the unused new tables intact. Preserve original files, old tables and receipts. No down migration, ledger edits or destructive cleanup.

## Clinical review (#44)

Choose an active exam for the patient. Review the full messages bound to the current task revision and any quoted file extracts. Remove unrelated patient details and verify measurements against the originals before checking the source box. Editing the source invalidates the proposal. Laboratory values require manual entry from the displayed evidence. Review its proposal before appending, edit the four sections and check the previous values before confirmation. Saving calls records.saveSoapDraft with the reviewed revision. Signing, clinical finalization and completion each stay in the native UI with their own checks. Opening a link never satisfies a dependency.

Only external prescriptions are submitted here. Enter medication, dose, frequency and start date from the source. There is no stock deduction or automatic charge. Use the native prescription form for dispensing. The prescription creates a visit work item. Check reconciliation in the encounter before completion. Changes to the patient, exam, closeout revision, unresolved work or safety warnings require a new review. Native creation also verifies the warning digest. The receipt key is the prescription operation ID.

## Retention and recovery (#45)

Review tickets last at most ten minutes. Leaving a tab idle invalidates the review when its ticket expires. Refresh and review again. This does not delete drafts. Draft and staging expiry is capped at 24 hours, conversation expiry at 30 days from creation. Reads enforce expiry independently of job success. Staff workspaces require an authorized actor in the same practice. Never expose staff transcripts, previews or staging paths to the owner portal.

Run the authenticated rate-limit-cleanup cron regularly. Each run retires up to 100 expired workspace drafts and redacts up to 20 expired conversations. The attachment loop attempts up to 50 deletions in five seconds. Check cron heartbeat, assistant alerts, overdue artifacts and cleanup_pending manifests separately. Repair provider access or the private mount, wait five minutes after a failed staging deletion and retry the job until the backlog drains. Use the native managed-file cleanup for retired pending manifests. Never remove an available original. Keep provider credentials and version support consistent during retries.

Pending, executing and reconciling effects protect their evidence. Investigate these with the original operation key and native identity before releasing any reservation. Never replay a write to clear a backlog. After conversation expiry the thread is inaccessible. Receipts and chart reports persist independently. Verify by running cleanup twice and checking the managed original, staff reports and receipt count.

On isolated PostgreSQL run test-assistant-workspace.sql and the five assistant integration suites serially with the #38 environment. For real S3 protocol coverage set ASSISTANT_S3_TEST=1 and start a disposable SeaweedFS mini server with bucket synthetic, access ID synthetic and secret synthetic-secret on loopback port 64808. Never point fixtures at production. The catalog test compares temporary Drizzle-derived definitions to migrated tables. The SQL test verifies isolation and indexed access on synthetic data and rolls back both fixtures.

## Server navigation

The speech provider supplies the transcript. Only the exact silence token from the generative transcription prompt represents silence. A dedicated speech server returns an empty transcript for silence. Preserve bracketed utterances and report oversized segments as errors rather than truncating corrections.

The planner and an independent model call interpret intent and check citations against the full source. Keep clinical language rules in lib/assistant/prompts. The server validates schemas, reference ranges, graph targets, permissions and confirmation state. Invalid model output can trigger one regeneration before any draft write. The review UI still highlights possible discrepancies for the clinician. Neither the highlights nor wording in the source route commands.

Start with assistant-planner for conversation reads and decisions, then assistant-proposal for the model call and atomic plan creation. For writes follow assistant-actions through assistant-tickets, assistant-inspection and assistant-receipts. Native chart helpers in assistant-chart are shared with the compatibility router. Keep authorization and transaction boundaries in these entry points. Never satisfy a dependency from a provider response alone.
