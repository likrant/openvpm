# Private multi-clinic paid features

For a privately hosted multi-clinic installation, the optional allowlist protects
the server operator's AI and SMS provider accounts. Leave hosted billing disabled
for ordinary free clinic access, and explicitly configure the web service:

```dotenv
CLINIC_PAID_FEATURES_MODE=allowlist
CLINIC_PRO_PRACTICE_IDS=clinic-uuid
```

List exact practice IDs separated by commas. An empty list denies all clinics;
wildcards are not supported. An invalid nonempty mode denies all clinics. An
unset mode keeps upstream self-host behavior (AI and SMS allowed), so configure
and verify the mode **before enabling public registration**. Apply the same
configuration to every web/worker instance and restart them after changes.

Get the intended clinic's ID through an administrator-controlled database
connection, for example `SELECT id, name FROM practices WHERE deleted_at IS NULL;`.
Identify the clinic carefully; never accept an ID supplied by an untrusted user.
Only the server administrator can change the environment. This is a private
deployment allowlist, not a subscription, payment system or spending limit.

The checks cover the AI access gate used by Agent, Scribe, assistant and paper
form reading, and SMS dispatch including retries. They do not disable email:
registration verification, password recovery, clinic communications and other
email may use a paid provider. Review provider credentials, quotas and every
other enabled integration separately before public signup. Test with synthetic
clinics: the allowed clinic should reach configured providers; a new clinic
should retain normal work but be denied AI and SMS. Review these provider
boundaries again whenever updating upstream or adding a new integration.
