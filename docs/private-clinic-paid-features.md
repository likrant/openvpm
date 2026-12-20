# Private multi-clinic paid features

For a private multi-clinic service, apply database migrations and configure each
web and worker process before public signup:

```dotenv
CLINIC_PAID_FEATURES_MODE=database
```

With this mode, new and existing clinics default to Free: AI and SMS are denied.
The operator can grant Pro through an administrator-controlled database session:

```sql
SELECT id, name, private_license_tier FROM practices WHERE deleted_at IS NULL;
UPDATE practices SET private_license_tier = 1 WHERE id = 'CLINIC-UUID';
```

Identify the clinic carefully and replace the placeholder with its UUID. Set the
field to `0` to revoke access. `0` means Free, `1` means Pro; all other values
are denied until explicitly supported. The clinic settings API does not expose a way
to modify this operator-owned field. Do not grant untrusted users direct database
write access. Changes take effect on subsequent provider calls without a restart.

An invalid nonempty mode denies AI and SMS. An unset mode preserves upstream
self-host behavior and allows AI and SMS for all clinics; verify the mode in
every process before enabling registration. Keep hosted billing disabled if
Free clinics should retain normal access to the application.

All outgoing email is disabled for **every** clinic while this mode is active,
including notifications, invitations, email verification and password reset.
Self-host registration does not require email verification, but email-based
password recovery and invitations will not work. Outgoing delivery reports a
failure, never a false success. Review other enabled paid integrations separately.

This is not a subscription, payment system or spending limit. Test with two
synthetic clinics before launch, and review provider boundaries after upstream
updates. AI checks cover Agent, Scribe, assistant and paper form reading; SMS
checks cover dispatch and explicit retries.
