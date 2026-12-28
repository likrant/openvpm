# Assistant workspace foundation (#37)

## Planning and review (#39)

Use assistantPlanner.start and receive before uploading files or sending audio to Scribe. Reserve an empty voice event first and fill it exactly once via transcript. Call propose after uploads finish. Reload with get and order by message sequence, placing delayed results at their parent event. Each plan uses only evidence from that turn. File quotes and page numbers are model claims requiring manual review. Text locators are zero-based UTF-16 offsets with an exclusive end.

Show the entire replacement draft and its affected tasks before calling applyChange with the reviewed thread revision, proposal ID and zero-based change index. Corrections and withdrawals require an explicit selectedId. They never authorize clinical writes. Only unambiguous dependencies within a new batch are suggested. Check verified output IDs and subject identity at execution. Threads expire after 30 days and new drafts after at most 24 hours. Test the planner with the same isolated database as #38 and mocked provider responses.

## Private attachments (#38)

For staff with agent access, create a user message.received event in an active thread first. Call assistantArtifacts.reserve with threadId, eventId, ordinal (1–3), mimeType, sizeBytes and checksumSha256. Commit before calling upload with threadId, id and base64 bytes. Retry the same reservation after interruption. A replacement needs a new message. Use list and preview after reload. Only render previews in isolated viewers. No storage keys or permanent file URLs are returned.

Use a private S3 bucket or private filesystem root. Keep the provider, bucket and mount stable until staging is drained. The assistant-staging/ namespace is excluded from clinical uploads. Limit each actor to 60 outstanding objects and 64 MiB total, each object to 3 MiB and 24 hours or the earlier message/thread expiry. Expiration immediately prevents reads. Schedule the existing rate-limit-cleanup cron for physical removal. Active sources and unresolved operations defer deletion. Promotion must lock the artifact before binding or reserving work, recheck status and expiry, and copy verified bytes to a distinct managed key. Never reuse the staging key in the chart.

Integration test assistant-artifacts.integration.test.ts requires ASSISTANT_ARTIFACT_TEST=1 and a disposable migrated artifacts_test on loopback port 64807 with RLS, POSTGRES_PASSWORD and OPENPIMS_APP_DB_PASSWORD. The S3 fixture exercises the SDK against loopback only.

The seven assistant tables are additive. Existing UI routes still use their legacy tables until the new handlers and views are ready. No legacy data is copied. The new proposal path creates independent tasks under a thread lock. Supply server-owned schemas and the authenticated staff context. Call lockedThread inside a protected procedure for existing threads. Set transaction-local app.assistant_actor_id from the authenticated user before thread creation or listing. Keep explicit ownership predicates even with RLS. Never use a database owner for application requests.

Review the journal against the target environment first. The assistant branch follows 0127. Integration must append after the existing private-plan migrations. Do not run pending license changes automatically. Test the journal on disposable PostgreSQL 16, install db:rls, then run packages/db/test-assistant-workspace.sql as owner with ON_ERROR_STOP. The test switches to openpims_app and rolls back synthetic fixtures.

Before a live rollout verify a restorable backup, RLS and the migration ledger. Roll back the application to the prior compatible image with the unused new tables intact. Preserve original files, old tables and receipts. No down migration, ledger edits or destructive cleanup. File staging, planner, execution and UI wiring follow in #38 through #45.
