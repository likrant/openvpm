# Romanian interface

Select Română on the practice sign-in page or in the expanded staff sidebar. Both ro-RO and ro-MD select the same catalog. A saved language overrides the browser preference. Switching languages preserves the clinic currency, country and time zone.

The English catalog is the source of message keys. Run pnpm i18n:check in apps/web after edits. Review terminology, plural forms and interpolated values in context. The catalog does not translate data entered by staff, generated files or arbitrary server errors.

The initial translation used the local Argos Translate English to Romanian 1.9 package based on OPUS-MT by Jörg Tiedemann and Santhosh Thottingal, with subsequent terminology and interface edits. The translation model is not bundled and is not required at runtime. Review clinical, consent and billing wording before production use.

UAH, RON and MDL are available under Setări → Datele clinicii → Regiune și taxe → Monedă. Selecting a currency does not perform exchange-rate conversion. OpenVPM card processing remains disabled for these currencies. Record payments collected externally using the existing workflow.
