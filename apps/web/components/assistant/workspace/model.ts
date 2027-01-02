import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers/_app";
import { z } from "zod";
import { kinds, planSchema, taskInput } from "@/lib/assistant/plan";
import { taskVersion } from "@/lib/assistant/workspace";

type Api = inferRouterOutputs<AppRouter>;
export type Conversation = Api["assistantPlanner"]["get"];
export type Card = Conversation["cards"][number];
export type Attachment = Api["assistantArtifacts"]["list"][number];
export type Preview = Api["assistantActions"]["preview"];
export type Target = Pick<Card, "id" | "revision" | "status" | "title">;
export type Selection = Target | { group: Target[]; title: string } | null;
export const supported: readonly string[] = kinds;
export const evidence = planSchema.shape.changes.element.shape.evidence;
export const fields = (value: unknown) =>
  z.object({ evidence }).safeParse(value).data?.evidence ?? [];
export const searchQueries = (value: unknown) =>
  planSchema.shape.changes.element
    .pick({ searchQueries: true })
    .strip()
    .safeParse(value).data?.searchQueries ?? [];
const draftFields = taskInput.omit({ evidence: true, searchQueries: true });
export const suggestions = (input: unknown) =>
  draftFields.safeParse(input).data;

export function changedSpan(previous: string, current: string) {
  const tokens = (s: string) => s.match(/\s+|[^\s]+/gu) ?? [];
  const a = tokens(previous),
    b = tokens(current);
  let start = 0,
    end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (
    end < Math.min(a.length, b.length) - start &&
    a.at(-1 - end) === b.at(-1 - end)
  )
    end++;
  return {
    prefix: b.slice(0, start).join(""),
    removed: a.slice(start, a.length - end).join(""),
    added: b.slice(start, b.length - end).join(""),
    suffix: b.slice(b.length - end).join(""),
  };
}

const savedReport = z.object({
  title: z.string(),
  summary: z.string().optional(),
  noteId: z.string().uuid(),
});
export const confirmedReport = (card: Card) =>
  savedReport.safeParse(card.output).data;

const validation = z.object({
  missing: z.array(z.string()).optional(),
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
  if ("group" in selection) {
    return {
      selectedGroup: selection.group.map(({ id, revision, status }) => {
        if (
          !cards.some(
            (c) =>
              c.id === id && c.revision === revision && c.status === status,
          )
        )
          throw Error("Stale target");
        return { id, revision, status };
      }),
    };
  }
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

// Keep the original card index for corrections, even if a reply contains multiple tasks.
export function inlineTasks(
  events: readonly Pick<
    Conversation["timeline"][number],
    "id" | "parentEventId"
  >[],
  cards: readonly Pick<Card, "originEventId">[],
) {
  const replies = new Map(
    events.filter((e) => e.parentEventId).map((e) => [e.parentEventId, e.id]),
  );
  const groups = new Map<string, number[]>();
  cards.forEach(({ originEventId }, index) => {
    const key = replies.get(originEventId) ?? originEventId;
    const group = groups.get(key);
    if (group) group.push(index);
    else groups.set(key, [index]);
  });
  return groups;
}

// A parent correction invalidates all descendants. Apply the most dependent
// drafts first so their new evidence survives the subsequent invalidation.
export function correctionOrder(
  changes: z.infer<typeof changeSet>["changes"],
  cards: Target[],
) {
  return changes
    .flatMap((change, index) =>
      change.action === "correct" &&
      cards.some(
        (c) =>
          c.id === change.target?.id && c.revision === change.target.revision,
      )
        ? [{ index, affected: change.invalidated.length }]
        : [],
    )
    .sort((a, b) => a.affected - b.affected)
    .map((c) => c.index);
}
