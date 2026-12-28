import { z } from "zod";

// Validate persisted JSON with the handler's actual schema, including on resume.
export function workspacePayload<T extends z.ZodType>(
  schema: T,
  value: unknown,
): z.output<T> {
  const parsed = schema.parse(value);
  const bytes = JSON.stringify(parsed);
  if (!bytes || new TextEncoder().encode(bytes).length > 512 * 1024) {
    throw new Error("Invalid assistant payload size");
  }
  return parsed;
}

export const taskVersion = z
  .object({
    revision: z.number().int().positive(),
    status: z.enum([
      "draft",
      "blocked",
      "needs_input",
      "ready",
      "approved",
      "executing",
      "completed",
      "failed",
      "reconciling",
      "rejected",
      "superseded",
      "expired",
    ]),
  })
  .strict();

type Version = z.infer<typeof taskVersion>;
type Change = "edit" | "invalidate" | "reject" | "replace" | "expire";

// Approval and execution belong to the authenticated action handler.
// This reducer cannot grant write authority.
export function changeReview(current: Version, change: Change) {
  const { revision, status } = taskVersion.parse(current);
  if (
    ![
      "draft",
      "blocked",
      "needs_input",
      "ready",
      "approved",
      "failed",
    ].includes(status)
  ) {
    throw new Error("Task cannot be revised");
  }
  const next = {
    edit: "draft",
    invalidate: "blocked",
    reject: "rejected",
    replace: "superseded",
    expire: "expired",
  } as const;
  return {
    status: next[change],
    revision: revision + 1,
    approvedBy: null,
    approvedAt: null,
    approvedRevision: null,
    validation: null,
    output: null,
    expectedVersion: null,
  };
}

export function affectedTasks(
  root: string,
  edges: ReadonlyArray<{ taskId: string; dependsOnTaskId: string }>,
) {
  const children = new Map<string, string[]>();
  for (const { taskId, dependsOnTaskId } of edges) {
    const ids = children.get(dependsOnTaskId) ?? [];
    ids.push(taskId);
    children.set(dependsOnTaskId, ids);
  }
  const seen = new Set([root]);
  for (const id of seen) {
    for (const child of children.get(id) ?? []) seen.add(child);
  }
  seen.delete(root);
  return [...seen];
}
