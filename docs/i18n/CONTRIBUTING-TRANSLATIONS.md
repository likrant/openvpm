# Contributing translations

English is the source language and the fallback. A missing translation renders
the English string. Translation files hold user-facing text only. Do not put
tax, legal, prescription, or reporting rules in them.

UI language is separate from formatting locale, country, and currency. Do not
change `apps/web/lib/locale/format.ts`, `COUNTRY_LOCALE`, or clinic region
codes to translate a screen.

## Claim a namespace

1. Claim a namespace on the language issue, for example
   [#346](https://github.com/evangauer/openvpm/issues/346) for Spanish
   (Latin America).
2. Edit only `apps/web/messages/<lang>.json`. Add keys that already exist in
   `apps/web/messages/en.json`. Supported files today are `en.json`,
   `ro.json`, `es-419.json`, `it.json`, and `uk.json`.
3. Run the checks:

   ```bash
   pnpm --filter @openpims/web i18n:check
   pnpm test
   ```

   `i18n:check` fails when a translation uses a key that English does not have,
   when a placeholder name does not match English, or when the ICU message does
   not parse. It prints how much of each language is still untranslated, and
   that report does not fail the check.
4. Preview the change with the language switcher on the sign-in screen, or set
   the `NEXT_LOCALE` cookie to `en`, `ro`, `es-419`, `it`, or `uk` and reload.
5. Open a pull request that links the language issue. Say whether the strings
   are a native review or a draft that still needs one.

The translated catalogs include machine-assisted text. Native review is especially important for clinical records, consent, billing and account access.

## Add UI copy

1. Add the key to `apps/web/messages/en.json` first. Keys are semantic
   (`auth.signIn.submit`), grouped by surface. Do not use an English sentence
   as the key.
2. Read it with `useTranslations` in a Client Component or `getTranslations` in
   a Server Component.
3. Leave the other language files alone when you do not have a translation.
   The missing key falls back to English.
4. Hardcoded English on a screen that already uses the catalog is rejected in
   review.

## Counts and terminology

Use named arguments and pass numeric counts directly to ICU plural messages. Keep the whole sentence in a single key. Check 0, 1, 2, 5, 11, 20, 21 and 22. Check date and time labels against the clinic timezone, including mobile appointment lists. Leave identifiers, database values and user-entered text unchanged.

The catalog check also flags encoded HTML entities, replacement characters and translation-tool annotations. Text goes through React escaping, so enter ordinary punctuation directly.

## Glossary

| Context | English | Ukrainian | Romanian | Spanish (Latin America) | Italian |
| --- | --- | --- | --- | --- | --- |
| Clinic settings | Practice | Клініка | Clinică | Clínica | Clinica |
| Scheduling | Appointment | Прийом | Programare | Cita | Appuntamento |
| Scheduling action | Book | Записати | Programează | Reservar | Prenota |
| Medical history | Patient chart | Картка пацієнта | Fișa pacientului | Historia clínica | Cartella clinica |
| Examination | Vital signs | Життєві показники | Semne vitale | Signos vitales | Parametri vitali |
| Medical history | Allergen | Алерген | Alergen | Alérgeno | Allergene |
| Prescription | Refill | Повторний відпуск | Eliberare repetată | Dispensación adicional | Nuova dispensazione |
| Accounting | Estimate | Кошторис | Deviz | Presupuesto | Preventivo |
| Invoice | Record payment | Зареєструвати оплату | Înregistrați plata | Registrar pago | Registra pagamento |
| Invoice | Void invoice | Скасувати рахунок | Anulați factura | Anular factura | Annulla fattura |
| Invoice | Refund payment | Повернути кошти | Rambursați plata | Reembolsar el pago | Rimborsa il pagamento |
| Accounting | Balance | Залишок | Sold | Saldo | Saldo |
| Invoice | Due date | Термін оплати | Data scadenței | Fecha de vencimiento | Scadenza |
| Controlled substance register | Witness | Свідок | Martor | Testigo | Testimone |
| Subscription | Trial | Пробний період | Perioadă de probă | Período de prueba | Periodo di prova |
| Follow-up | Pending | Очікує | În așteptare | Pendiente | In attesa |


Propose terminology in `docs/i18n/<lang>/glossary.md`. That path is a proposal.
Confirm it with a maintainer before treating it as the canonical glossary.
Keep regulatory notes out of the glossary. Link the language issue when you
add terms.

## Clinical and billing checks

Keep product names, numeric values and measurement units intact. The vaccine
name example must include the literal word `Rabies` because the current
vaccination policy uses it to show the additional fields. Show the translated
name alongside it. Verify the form in each locale without saving a record.

Distinguish a refill authorized for an external pharmacy from a dispense
from clinic stock. Check the stock and billing consequences in both dialogs.
Voiding an invoice, waiving a charge, applying a credit and refunding a
payment are separate actions.

## Inline formatting

Translate each sentence or paragraph as one message, including punctuation and spaces. Use `tr.rich()` for inline formatting and links. Translators can move tags and named values together, for example `"resetLinkSent": "If an account exists for <strong>{email}</strong>, we have sent a reset link."` Keep the React components, link destinations and runtime values in the caller. Never inject catalog text as raw HTML. Preserve literal API scopes and configuration names.
