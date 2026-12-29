import {
  anchor,
  cardState,
  details,
  fields,
  status,
  supported,
  type Card,
  type Conversation,
} from "./model";
import type { Workspace } from "./use-workspace";
import { Review } from "./review";
import { jump, secondary } from "./styles";

export function TaskCard({
  m,
  data,
  card,
  index,
  locked,
}: {
  m: Workspace;
  data: Conversation;
  card: Card;
  index: number;
  locked: boolean;
}) {
  const { t, w } = m;
  const appointmentLabel = m.w("booking");
  const { dependencies, sources, operations, editable, canPreview, deferred } =
    cardState(data, card);
  const validation = details(card);
  const labels: Record<string, string> = {
    "client.find": t("actionFindClient"),
    "client.create": t("actionClient"),
    "client.update": w("clientUpdate"),
    "patient.find": t("actionFindPatient"),
    "patient.create": t("actionPatient"),
    "patient.update": w("patientUpdate"),
    "appointment.create": w("booking"),
    "appointment.start": w("visit"),
    "document.attach": w("attachFile"),
    "laboratory.import": t("labResults"),
    "soap.prepare": t("actionNote"),
    "soap.update": w("editNote"),
    "prescription.create": w("prescription"),
  };
  return (
    <article
      id={"task-" + card.id}
      tabIndex={-1}
      className="space-y-3 rounded-xl border border-border bg-card p-4 text-sm [overflow-wrap:anywhere] focus:ring-2 focus:ring-primary"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          #{index + 1} · {labels[card.kind] ?? t("proposedAction")} · v
          {card.revision}
        </span>
        <span className="rounded-full bg-primary/10 px-2 py-1 font-medium">
          {deferred ? w("deferred") : w(status(card.status))}
        </span>
      </div>
      <h3 className="text-base font-semibold">{card.title}</h3>
      {fields(card.input).map((field, i) => (
        <div key={i}>
          <span className="text-muted-foreground">{field.name} · </span>
          {field.quote}
          {field.page && " · p. " + field.page}
        </div>
      ))}
      {validation.identityReviewRequired && (
        <p className="font-medium">{w("identity")}</p>
      )}
      {validation.uncertainty?.map((u, i) => (
        <p key={i}>
          {t("uncertain")} · {u}
        </p>
      ))}
      {dependencies.map(({ edge, parent, done }, i) => (
        <div key={i}>
          {done ? "✓" : w("requires")} ·{" "}
          <button
            className={jump}
            disabled={!parent}
            onClick={() => anchor("task-" + edge.dependsOnTaskId)}
          >
            {parent?.title ?? t("missing")}
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {sources.map((s, i) => {
          const file = m.files.find((f) => f.id === s.artifactId);
          return (
            <button
              key={s.id}
              className={jump + " text-left text-xs"}
              onClick={() =>
                anchor(file ? "file-" + file.id : "event-" + s.eventId)
              }
            >
              {w("source")} {i + 1} · {s.fieldPath}{" "}
              {s.artifactId && !file && t("missing")}{" "}
              {s.disposition &&
                w(
                  s.disposition === "attach"
                    ? "attachFile"
                    : s.disposition === "extract_only"
                      ? "extract"
                      : s.disposition === "reference"
                        ? "reference"
                        : "undecided",
                )}
            </button>
          );
        })}
      </div>
      {operations.map((op) => (
        <div key={op.key} role="status">
          {w("operation")} {op.sequence} ·{" "}
          {w(
            op.status === "pending" || op.status === "cancelled"
              ? op.status
              : status(op.status),
          )}{" "}
          {op.status === "completed" && op.entityId && (
            <p>
              {op.entityType === "soap_draft"
                ? t("actionNote")
                : op.entityType === "prescription"
                  ? w("prescription")
                  : op.entityType === "file"
                    ? w("attachFile")
                    : op.entityType === "chart_note"
                      ? t("docImportTitle")
                      : op.entityType === "appointment"
                        ? appointmentLabel
                        : op.entityType === "patient"
                          ? t("patientName")
                          : t("ownerName")}{" "}
              · {op.entityId}
              {card.appointmentId &&
                (op.entityType === "soap_draft" ||
                  op.entityType === "prescription") && (
                  <a
                    className="block underline"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={"/encounters/" + card.appointmentId}
                  >
                    {w("visit")}
                  </a>
                )}
              {card.patientId &&
                card.appointmentId &&
                op.entityType === "soap_draft" && (
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block underline"
                    href={
                      "/records/new-soap/" +
                      card.patientId +
                      "?appointmentId=" +
                      card.appointmentId
                    }
                  >
                    {w("editNote")}
                  </a>
                )}
            </p>
          )}
          {["reconciling", "executing"].includes(op.status) && (
            <button
              disabled={locked}
              className={secondary}
              onClick={() =>
                m.run(() =>
                  m.reconcile.mutateAsync({
                    threadId: m.threadId,
                    taskId: card.id,
                    revision: card.revision,
                    key: op.key,
                    hash: op.hash,
                  }),
                )
              }
            >
              {w("check")}
            </button>
          )}
        </div>
      ))}
      {editable && (
        <fieldset className="min-w-0 space-y-3" disabled={locked}>
          {!supported.includes(card.kind) && (
            <p className="text-muted-foreground">{w("unsupported")}</p>
          )}
          {canPreview && <Review m={m} card={card} />}
          {canPreview &&
            [
              "client.find",
              "client.create",
              "patient.find",
              "patient.create",
            ].includes(card.kind) && (
              <button
                className={jump}
                onClick={() => m.decision(card, "switchRegistration")}
              >
                {t(
                  card.kind === "client.find"
                    ? "regCreateClient"
                    : card.kind === "client.create"
                      ? "regUseClient"
                      : card.kind === "patient.find"
                        ? "regCreatePatient"
                        : "regUsePatient",
                )}
              </button>
            )}
          <div className="flex flex-wrap gap-3 text-sm">
            {!deferred && (
              <button className={jump} onClick={() => m.select(card)}>
                {w("correct")}
              </button>
            )}
            <button
              className={jump}
              onClick={() => m.decision(card, deferred ? "resume" : "defer")}
            >
              {w(deferred ? "resume" : "defer")}
            </button>
            <button
              className="text-destructive underline"
              onClick={() => m.decision(card, "withdraw")}
            >
              {w("reject")}
            </button>
          </div>
        </fieldset>
      )}
    </article>
  );
}
