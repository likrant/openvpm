import { CheckCircle2 } from "lucide-react";
import {
  anchor,
  cardState,
  suggestions,
  confirmedReport,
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
  mobile = false,
  compact = false,
}: {
  m: Workspace;
  data: Conversation;
  card: Card;
  index: number;
  locked: boolean;
  mobile?: boolean;
  compact?: boolean;
}) {
  const { t, w } = m;
  const appointmentLabel = m.w("booking");
  const { dependencies, sources, operations, editable, canPreview, deferred } =
    cardState(data, card);
  const validation = details(card);
  const saved = confirmedReport(card);
  const document = saved ?? suggestions(card.input)?.document;
  const needsVisit =
    card.status === "blocked" &&
    validation.missing?.includes("appointmentId") &&
    !data.defaults.appointmentId &&
    card.kind.startsWith("soap.");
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
  const completed = mobile && card.status === "completed";
  const label =
    saved?.title ??
    (card.kind === "appointment.start"
      ? card.title
      : (labels[card.kind] ?? t("proposedAction")));
  const folded = completed || (compact && !card.kind.endsWith(".find"));
  const visitReview = canPreview && !!card.patientId && !!card.appointmentId;
  const badge = deferred
    ? w("deferred")
    : visitReview &&
        !validation.uncertainty?.length &&
        !validation.missing?.length &&
        ["draft", "ready", "needs_input"].includes(card.status)
      ? t("visitReview")
      : w(status(card.status));
  const content = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground max-lg:text-sm max-lg:font-semibold max-lg:text-foreground">
          {mobile ? (
            label
          ) : (
            <>
              #{index + 1} · {label} · v{card.revision}
            </>
          )}
        </span>
        <span className="rounded-full bg-primary/10 px-2 py-1 font-medium">
          {badge}
        </span>
      </div>
      {needsVisit && <p className="text-sm font-medium">{t("chooseExam")}</p>}
      {document && (!completed || saved) && (
        <div className="space-y-1">
          <strong>
            {w("source")} {fields(card.input).find((f) => f.file)?.file} ·{" "}
            {document.title}
          </strong>
          <p>{document.summary}</p>
        </div>
      )}
      {!mobile && !document && (
        <h3 className="text-base font-semibold">{card.title}</h3>
      )}
      <details open={!mobile} className={compact ? "text-xs" : ""}>
        <summary className="cursor-pointer text-xs text-muted-foreground lg:hidden">
          {w("source")} · {sources.length}
        </summary>
        {fields(card.input).map((field, i) => (
          <div key={i}>
            {!mobile && (
              <span className="text-muted-foreground">{field.name} · </span>
            )}
            {field.quote}
            {field.page && " · p. " + field.page}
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
                {w("source")} {i + 1} {!mobile && <>· {s.fieldPath}</>}{" "}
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
      </details>
      {editable && !visitReview && validation.identityReviewRequired && (
        <p className="font-medium">{w("identity")}</p>
      )}
      {editable &&
        !card.kind.endsWith(".find") &&
        validation.uncertainty?.map((u, i) => (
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
              {!mobile && <>· {op.entityId}</>}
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
          {canPreview && (
            <Review
              expanded={folded && visitReview}
              key={card.revision}
              m={m}
              card={card}
            />
          )}
          {canPreview &&
            ["client.create", "patient.create"].includes(card.kind) && (
              <button
                className={jump}
                onClick={() => m.decision(card, "switchRegistration")}
              >
                {t(
                  card.kind === "client.create"
                    ? "regUseClient"
                    : "regUsePatient",
                )}
              </button>
            )}
          <details open={!mobile} className={compact ? "text-xs" : ""}>
            <summary className="cursor-pointer text-xs text-muted-foreground lg:hidden">
              {t("moreTask")}
            </summary>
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
          </details>
        </fieldset>
      )}
    </>
  );
  return (
    <article
      id={"task-" + card.id}
      tabIndex={-1}
      className={
        "rounded-2xl border bg-card text-sm [overflow-wrap:anywhere] focus:ring-2 focus:ring-primary " +
        (folded
          ? "border-border"
          : "space-y-3 border-border p-4 max-lg:space-y-1.5 max-lg:p-3 max-lg:border-primary/30")
      }
    >
      {folded ? (
        <details>
          <summary className="relative cursor-pointer px-3 py-3 font-medium text-primary">
            {completed && <CheckCircle2 className="mr-2 inline size-4" />}
            {document?.title ?? label}
            {completed ? (
              <span className="sr-only">{w("completed")}</span>
            ) : (
              <span className="ml-2 text-xs text-muted-foreground">
                {badge}
              </span>
            )}
            {compact && !completed && document && (
              <span className="mt-1 block text-sm font-normal text-foreground">
                {document.summary}
              </span>
            )}
          </summary>
          <div className="space-y-3 border-t border-border p-3">{content}</div>
        </details>
      ) : (
        content
      )}
    </article>
  );
}
