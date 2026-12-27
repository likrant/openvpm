import { expect, it } from "vitest";
import { canResume } from "../resume";

it("rejects stale, mismatched and closed visits", () => {
  const ref = { appointmentId: crypto.randomUUID(), patientId: crypto.randomUUID(), expires: 2 };
  const appt = { id: ref.appointmentId, patientId: ref.patientId, status: "in_exam" };
  expect(canResume(ref, appt, 1)).toBe(true);
  expect(canResume(ref, { ...appt, status: "checked_out" }, 1)).toBe(false);
  expect(canResume(ref, { ...appt, patientId: crypto.randomUUID() }, 1)).toBe(false);
});
