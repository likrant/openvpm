import type { appointmentStatusEnum } from "@openpims/db";

/** No booking, signature or record write can result from restoring this state. */
export function visitGuide<T extends { id: string; status: (typeof appointmentStatusEnum.enumValues)[number] }>(
  rows: readonly T[] | undefined, selectedId: string | null, fetching: boolean,
) {
  const available = !fetching && rows !== undefined;
  const selected = available ? rows.find(row => row.id === selectedId) : undefined;
  const active = rows?.filter(row => ["checked_in", "in_exam"].includes(row.status)) ?? [];
  const previous = rows?.find(row => row.status === "checked_out" && row.id !== selectedId);
  return {
    selected, previous, active,
    // A truncated list cannot rule out an existing visit.
    maySchedule: available && rows.length < 20 && active.length === 0,
    needsChoice: available && !selected && active.length > 1,
  };
}

export function wantsVisitReview(text: string) {
  return /(?:\b(?:visit|appointment|exam|consultation|encounter)s?\b|прийом|візит|огляд|при[её]м|осмотр)/iu.test(text);
}
