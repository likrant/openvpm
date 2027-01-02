import { ClinicalFields, ClinicalPreview } from "./clinical-fields";
import { ImportFields, ImportPreview } from "./import-fields";
import { useTranslations } from "next-intl";
import { PATIENT_SPECIES } from "@/lib/patients/species";
import { useReview } from "./use-review";
import type { Card } from "./model";
import type { Workspace } from "./use-workspace";
import { primary, secondary, input } from "./styles";
import { VisitFields, VisitPreview } from "./visit-fields";

export function Review({
  m,
  card,
  expanded,
}: {
  m: Workspace;
  card: Card;
  expanded?: boolean;
}) {
  const r = useReview(m, card, expanded),
    species = useTranslations("species");
  const { t } = m;
  if (!r.open)
    return (
      <button className={primary} onClick={() => r.setOpen(true)}>
        {t("regPreview")}
      </button>
    );
  if (r.preview) {
    const { command, domain } = r.preview;
    return (
      <div className="space-y-3 rounded-lg border border-primary/40 bg-background p-3">
        <strong>{t("regReview")}</strong>
        <ClinicalPreview m={m} r={r} />
        <VisitPreview preview={r.preview} />
        <ImportPreview m={m} r={r} />
        {domain.owner && (
          <p>
            {t("ownerName")} · {domain.owner.firstName} {domain.owner.lastName}{" "}
            {domain.owner.phone && " · " + domain.owner.phone}
          </p>
        )}
        {domain.selected && (
          <p>
            {t("patientName")} · {domain.selected.name} ·{" "}
            {species(domain.selected.species)} {domain.selected.breed}
          </p>
        )}
        {command.kind === "client.update" && (
          <div>
            {m.w("clientUpdate")}
            {command.values.firstName && (
              <p>
                {t("regFirstName")} · {domain.owner?.firstName} →{" "}
                {command.values.firstName}
              </p>
            )}
            {command.values.lastName && (
              <p>
                {t("regLastName")} · {domain.owner?.lastName} →{" "}
                {command.values.lastName}
              </p>
            )}
            {command.values.phone && (
              <p>
                {t("phone")} · {domain.owner?.phone} → {command.values.phone}
              </p>
            )}
          </div>
        )}
        {command.kind === "patient.update" && (
          <div>
            {m.w("patientUpdate")}
            {command.values.name && (
              <p>
                {t("patientName")} · {domain.selected?.name} →{" "}
                {command.values.name}
              </p>
            )}
            {command.values.species && (
              <p>
                {t("species")} ·{" "}
                {domain.selected && species(domain.selected.species)} →{" "}
                {species(command.values.species)}
              </p>
            )}
            {command.values.breed && (
              <p>
                {t("breed")} · {domain.selected?.breed} → {command.values.breed}
              </p>
            )}
          </div>
        )}
        {command.kind === "client.create" && (
          <p>
            {t("regCreateClient")} · {command.values.firstName}{" "}
            {command.values.lastName} · {command.values.phone}
          </p>
        )}
        {command.kind === "patient.create" && (
          <p>
            {t("regCreatePatient")} · {command.values.name} ·{" "}
            {species(command.values.species)} · {command.values.breed}
          </p>
        )}
        {domain.matches.length > 0 && (
          <div className="space-y-2">
            <strong>{t("regDuplicates")}</strong>
            {domain.matches.map((row) => (
              <p key={row.id}>
                {row.firstName} {row.lastName} ·{" "}
                {"name" in row ? row.name : row.phone} · {row.id.slice(-8)}
              </p>
            ))}
            <label>
              <input
                type="checkbox"
                checked={r.ack}
                onChange={(e) => r.setAck(e.target.checked)}
              />{" "}
              {t("regAcknowledge")}
            </label>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button className={secondary} onClick={r.edit}>
            {t("regEdit")}
          </button>
          <button className={primary} disabled={!r.ready} onClick={r.approve}>
            {t("regConfirm")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {r.boundOwner && (
        <p>
          {t("regUseClient")} · {r.boundOwner.slice(-8)}
        </p>
      )}
      {r.boundPatient && <p>{t("regUsePatient")}</p>}
      {card.kind !== "client.create" && !r.boundOwner && !r.boundPatient && (
        <div className="space-y-2">
          {r.suggestion && (
            <button
              className={secondary}
              aria-pressed={r.selection === r.suggestion}
              onClick={() => r.setSelection(r.suggestion!)}
            >
              {r.selection === r.suggestion && "✓ "}
              {t(r.patientSearch ? "regUsePatient" : "regUseClient")} ·{" "}
              {r.suggestion.slice(-8)}
            </button>
          )}
          <div className="flex items-end gap-2">
            <label className="min-w-0 flex-1">
              {r.patientSearch ? t("patientName") : t("ownerName")}
              <input
                className={input}
                value={r.query}
                disabled={r.searching}
                maxLength={128}
                onChange={(e) => r.changeQuery(e.target.value)}
              />
            </label>
            <button
              className={secondary}
              onClick={r.search}
              disabled={r.searching || r.query.trim().length < 2}
            >
              {t("regSearch")}
            </button>
          </div>
          {r.failed && <p role="alert">{t("regError")}</p>}
          {r.searching && <p role="status">{t("regSearching")}</p>}
          {r.results && !r.lookup && (
            <label className="block">
              {t("regSearchResults")}
              <select
                className={input}
                value={r.selection}
                onChange={(e) => r.setSelection(e.target.value)}
              >
                <option value="">{t("regNotChosen")}</option>
                {r.patientSearch
                  ? r.results.patientMatches.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {species(p.species)} · {p.firstName}{" "}
                        {p.lastName} · {p.id.slice(-8)}
                      </option>
                    ))
                  : r.results.clientMatches.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.firstName} {c.lastName} · {c.phone} ·{" "}
                        {c.id.slice(-8)}
                      </option>
                    ))}
              </select>
            </label>
          )}
          {r.lookup && r.results && (
            <div role="status">
              {t(
                r.results.otherPets && r.results.patientMatches.length
                  ? "regOtherPets"
                  : "regSearchResults",
              )}{" "}
              ·{" "}
              {
                (r.patientSearch
                  ? r.results.patientMatches
                  : r.results.clientMatches
                ).length
              }
              <ul>
                {(r.patientSearch
                  ? r.results.patientMatches
                  : r.results.clientMatches
                ).map((row) => (
                  <li key={row.id} className="my-2">
                    <a
                      className="underline"
                      href={
                        ("name" in row ? "/patients/" : "/clients/") + row.id
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {"name" in row &&
                        row.name + " · " + species(row.species) + " · "}
                      {row.firstName} {row.lastName}{" "}
                      {"phone" in row && row.phone} · {row.id.slice(-8)}
                    </a>
                    <button
                      className={secondary}
                      aria-pressed={r.selection === row.id}
                      onClick={() => r.choose(row.id)}
                    >
                      {t(r.patientSearch ? "regUsePatient" : "regUseClient")}
                    </button>
                  </li>
                ))}
              </ul>
              {r.patientSearch && !r.ownerId ? (
                <p>{t("regAskOwner")}</p>
              ) : (
                <button
                  className={secondary}
                  onClick={() => m.decision(card, "switchRegistration")}
                >
                  {t(r.patientSearch ? "regCreatePatient" : "regCreateClient")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {r.clinical.active && r.selection && <ClinicalFields m={m} r={r} />}
      {r.document.active && r.selection && <ImportFields m={m} r={r} />}
      {(r.schedule.booking || r.schedule.starting) && r.selection && (
        <VisitFields schedule={r.schedule} />
      )}
      {card.kind.endsWith(".update") && <p>{m.w("onlyChanges")}</p>}
      {(card.kind === "client.create" || card.kind === "client.update") &&
        (["firstName", "lastName", "phone"] as const).map((k) => (
          <label key={k} className="block">
            {t(
              k === "firstName"
                ? "regFirstName"
                : k === "lastName"
                  ? "regLastName"
                  : "phone",
            )}
            <input
              className={input}
              value={r.values[k]}
              onChange={(e) => r.set(k, e.target.value)}
            />
          </label>
        ))}
      {(card.kind === "patient.create" || card.kind === "patient.update") && (
        <>
          <label className="block">
            {t("patientName")}
            <input
              className={input}
              value={r.values.name}
              onChange={(e) => r.set("name", e.target.value)}
            />
          </label>
          <label className="block">
            {t("species")}
            <select
              className={input}
              value={r.values.species}
              onChange={(e) => r.set("species", e.target.value)}
            >
              <option value="">{t("regChooseSpecies")}</option>
              {PATIENT_SPECIES.map((s) => (
                <option key={s} value={s}>
                  {species(s)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t("breed")}
            <input
              className={input}
              value={r.values.breed}
              onChange={(e) => r.set("breed", e.target.value)}
            />
          </label>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {!r.lookup && (
          <button className={secondary} onClick={() => r.setOpen(false)}>
            {t("close")}
          </button>
        )}
        {!r.lookup && (
          <button className={primary} disabled={!r.valid} onClick={r.review}>
            {t("regPreview")}
          </button>
        )}
      </div>
    </div>
  );
}
