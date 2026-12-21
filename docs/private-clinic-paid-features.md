# Private multi-clinic plans

Set `CLINIC_PAID_FEATURES_MODE=database` in every web/worker process and leave
`HOSTED_BILLING_ENABLED` unset. Apply migrations before starting the new code.
Without the mode, upstream self-host behavior permits all paid features; an
unknown nonempty mode denies AI and SMS. Do not enable public registration
until the mode and provider boundaries are tested.

New practices receive the existing `subscription_tier=cloud`. In this private
mode Cloud has normal clinic access but AI and SMS are blocked, regardless of
upstream included allowances or overage pricing. Only `enterprise` permits AI
and SMS, without a new usage cap (providers can have their own limits). Existing
`free`, legacy, unknown, and missing tiers fail closed for those providers.
This does not create a subscription or payment mechanism.

Grant or revoke access only using an operator-controlled database session:

```sql
SELECT id, name, subscription_tier FROM practices WHERE deleted_at IS NULL;
UPDATE practices SET subscription_tier = 'enterprise' WHERE id = 'CLINIC-UUID';
-- To revoke: UPDATE practices SET subscription_tier = 'cloud' WHERE id = 'CLINIC-UUID';
```

Verify the clinic UUID before changing it. The clinic settings API rejects
attempts to update the tier. Do not give clinic users direct DB write access.
Changes take effect on subsequent provider calls without a restart. Outgoing
email is disabled for all clinics in this mode, including invitations and email
password recovery. AI and SMS still require provider credentials and settings.

See [upgrade and migration procedure](private-clinic-migrations.md) before
deploying or merging upstream. Stripe's existing subscription webhooks can
change the same tier; do not connect subscription billing in this mode without
a reviewed integration. Client invoice payments are a separate feature.
