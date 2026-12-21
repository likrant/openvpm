# Private clinic plan upgrades and migrations

This branch was based on upstream development 675a9ad2ed3a9aef6d3b3b2eeef37e25b2b9175d
and AI Assistant d4440ade2af0a64d602c392f84dcc36a74cf42d9. Record the actual
upstream and integration commit each time; this is not a guarantee of upstream
compatibility. Never rewrite a migration already applied to any database.

## Retiring the old private license column

Migration 0128 was published and may already be applied. Keep its file and
snapshot intact. Migration 0129 copies `private_license_tier=1` to
`subscription_tier=enterprise`, then removes the column if present. Other
tiers are left unchanged; an old `free` practice remains functional in private
mode but cannot use AI or SMS. New registrations default to Cloud. The license
status migration does not enable any provider or send a payment.

Before migration, take and verify a restorable backup, list the existing tier
and old license for each clinic, and stop all old application instances and
background workers. Old code still requires the column and must not run after
0129. Confirm the database migration ledger matches this branch. If the column
was added manually without recording 0128, the 0128 ADD may fail: investigate
the actual schema and ledger before choosing a repair; do not blindly baseline
or delete migration history. Run migrations from the intended integration build
with an authorized schema-owner credential and `pnpm --filter @openpims/db db:migrate`.
Verify values, schema and startup before restoring traffic. The SQL in 0129 can
also be reviewed for a separately managed manual cleanup; do not run it while
the previous application version is active.

## Each upstream update

1. Fetch and record the precise upstream revision; inspect upstream changes to
   plan definitions, registration, AI provider calls, speech, SMS dispatch and
   retries, background workers, email, billing/Stripe webhooks and the plan UI.
2. Merge only the recorded upstream revision into the appropriate feature branch.
   Review migration numbers, journal lineage and snapshots. Independent branches
   may create migrations with the same number; resolve *before deployment*.
   Never rewrite a migration applied elsewhere; prepare a new forward migration.
3. Keep private mode opt-in and fail closed for unknown plans/mode and database
   errors. Hosted billing must remain off for this deployment. Check that Free
   and Cloud cannot reach any paid provider, that Enterprise can, and that
   normal work stays available. Audit any newly added cost-bearing integration.
   Included quotas are not security boundaries: paid overages may be allowed.
4. On an isolated database, run the full ordered migrations, test upgrades from
   an actual representative backup and verify rollback compatibility. Run unit,
   integration, type, i18n and production build checks appropriate to changes.
   Confirm every app/worker receives the same private mode setting.
5. Before hosting, take a verified backup and review expected schema changes.
   Coordinate downtime when old and new schemas are incompatible; run the
   migration once with owner permissions, then deploy the compatible image.
   Never seed an existing database. Verify synthetic Cloud/Enterprise access,
   email blocking, SMS retry and AI/Scribe/Agent before reopening traffic.

Stripe can overwrite `subscription_tier`. Treat payments integration as a new
feature requiring webhook, cancellation, idempotency, access and provider-spend
tests. Do not assume upstream Stripe subscription flow matches this mode.
