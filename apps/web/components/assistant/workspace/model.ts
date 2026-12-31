import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers/_app";
import { z } from "zod";
import { kinds, planSchema } from "@/lib/assistant/plan";
import { taskVersion } from "@/lib/assistant/workspace";

type Api = inferRouterOutputs<AppRouter>;
export type Conversation = Api["assistantPlanner"]["get"];
export type Card = Conversation["cards"][number];
export type Attachment = Api["assistantArtifacts"]["list"][number];
export type Preview = Api["assistantActions"]["preview"];
export type Target = Pick<Card, "id" | "revision" | "status" | "title">;
export type Selection = Target | null;
export const supported: readonly string[] = kinds;
export const evidence = planSchema.shape.changes.element.shape.evidence;
export const fields = (value: unknown) =>
  z.object({ evidence }).safeParse(value).data?.evidence ?? [];
export const searchQueries = (value: unknown) =>
  planSchema.shape.changes.element.pick({ searchQueries: true }).strip()
    .safeParse(value).data?.searchQueries ?? [];
const validation = z.object({
  uncertainty: z.array(z.string()).optional(),
  deferred: z.boolean().optional(),
  identityReviewRequired: z.boolean().optional(),
});
export const details = (c: Card) =>
  validation.safeParse(c.validation).data ?? {};
export const changeSet = z.object({
  changes: z.array(
    planSchema.shape.changes.element.strip().extend({
      target: z.object({ id: z.string(), revision: z.number() }).nullable(),
      invalidated: z.array(z.string()),
    }),
  ),
});
export const status = (s: string) =>
  taskVersion.shape.status.safeParse(s).data ?? "blocked";
export function cardState(data: Conversation, card: Card) {
  const operations = data.operations.filter(
    (o) => o.taskId === card.id && o.revision === card.revision,
  );
  const dependencies = data.dependencies
    .filter((d) => d.taskId === card.id && d.dependencyType !== "optional")
    .map((edge) => {
      const parent = data.cards.find((c) => c.id === edge.dependsOnTaskId);
      return {
        parent,
        edge,
        done:
          parent?.status === "completed" &&
          (edge.boundRevision === null ||
            edge.boundRevision === parent.revision),
      };
    });
  const sources = data.sources.filter(
    (s) => s.taskId === card.id && s.taskRevision === card.revision,
  );
  const editable =
    ["draft", "ready", "blocked", "needs_input", "failed"].includes(
      card.status,
    ) && !operations.length;
  const deferred = editable && !!details(card).deferred;
  const canPreview =
    editable &&
    !deferred &&
    supported.includes(card.kind) &&
    dependencies.every((d) => d.done) &&
    card.status !== "failed";
  return { sources, dependencies, editable, canPreview, deferred, operations };
}
export function correctionTarget(cards: Card[], selection: Selection) {
  if (!selection) return {};
  if (
    !cards.some(
      (c) =>
        c.id === selection.id &&
        c.revision === selection.revision &&
        c.status === selection.status,
    )
  )
    throw Error("Stale target");
  return {
    selectedId: selection.id,
    selectedRevision: selection.revision,
    selectedStatus: selection.status,
  };
}
export function canConfirm(
  card: Target,
  preview: Preview | undefined,
  acknowledged: boolean,
) {
  return (
    !!preview &&
    preview.until > Date.now() &&
    card.status === "ready" &&
    card.id === preview.ticket.taskId &&
    card.revision === preview.ticket.revision &&
    (!(
      preview.domain.matches.length ||
      preview.repeat ||
      preview.clinical?.warnings.length
    ) ||
      acknowledged)
  );
}
export function anchor(id: string) {
  const node = document.getElementById(id);
  node?.scrollIntoView({ block: "center" });
  node?.focus({ preventScroll: true });
}

export function reviewContext(card: Card, data?: Conversation) {
  const ids = new Set(
    data?.sources
      .filter((s) => s.taskId === card.id && s.taskRevision === card.revision)
      .map((s) => s.eventId),
  );
  const messages =
    data?.timeline
      .filter(
        (e) =>
          ids.has(e.id) &&
          e.eventType === "message.received" &&
          e.actorType === "user",
      )
      .map((e) => e.content)
      .filter(Boolean) ?? [];
  const extracts = fields(card.input)
    .filter((row) => row.file !== null)
    .map((row) => row.quote);
  return [...messages, ...extracts].join("\n");
}
