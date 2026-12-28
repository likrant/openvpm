# Assistant workspace foundation (#37)

The seven assistant tables are additive. Existing UI routes still use their legacy tables until the new handlers and views are ready. No legacy data is copied. The new proposal path creates independent tasks under a thread lock. Supply server-owned schemas and the authenticated staff context. Call lockedThread inside a protected procedure for existing threads. Set transaction-local app.assistant_actor_id from the authenticated user before thread creation or listing. Keep explicit ownership predicates even with RLS. Never use a database owner for application requests.

Review the journal against the target environment first. The assistant branch follows 0127. Integration must append after the existing private-plan migrations. Do not run pending license changes automatically. Test the journal on disposable PostgreSQL 16, install db:rls, then run packages/db/test-assistant-workspace.sql as owner with ON_ERROR_STOP. The test switches to openpims_app and rolls back synthetic fixtures.

Before a live rollout verify a restorable backup, RLS and the migration ledger. Roll back the application to the prior compatible image with the unused new tables intact. Preserve original files, old tables and receipts. No down migration, ledger edits or destructive cleanup. File staging, planner, execution and UI wiring follow in #38 through #45.
