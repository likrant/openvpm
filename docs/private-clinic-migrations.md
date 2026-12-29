# Private clinic plan upgrades and migrations

The integration baseline is upstream development 108c34fe47ef17590e9bd1e97a1906c25de315b1.
Keep upstream SQL, journal entries and snapshots through 0127 byte-for-byte
compatible. The fork appends 0128_assistant_workspace. It creates no license
column and changes no subscription tier. Private gating uses subscription_tier.

## Existing installations

The old fork used 0125–0127 for assistant tables and 0128–0129 for a private
license column and its retirement. Its workspace migration was 0128 or 0130
depending on the branch. Those numbers now have different meanings. The
previous integration history is available at f7f8711b for diagnosis only.

Before any rollout, compare the ledger hashes and timestamps with the target
Linux image using db:migrations:conformance with MIGRATION_CONFORMANCE_MODE=prefix.
Stop on mismatch. Never run automatic migration or startup against a divergent
database. Do not delete ledger entries, drop tables, or transfer grants to force
a match. Check for private_license_tier and compare the actual tables, policies
and triggers on a restored backup. Plan a separately approved reconciliation
for that installation. Verify exact conformance and test clinical access before
using a reconciled copy. Keep the prior app and its matching backup together.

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
