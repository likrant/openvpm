// Browser-tab progress only. Native records remain authoritative. No clinical text,
// user credentials or serialized commands enter browser storage.
export type Progress = "opened" | "saved" | "failed";
type Target = "prescriptions" | "procedures" | "schedule";
export const progressEvent = "openvpm-action-progress";

export function actionProgress(key: string): Progress | null {
  try {
    const status = sessionStorage.getItem("progress:" + key);
    if (status === "opened" || status === "saved" || status === "failed") return status;
  } catch { /* Optional tab storage. */ }
  return null;
}

export function startAction(key: string, patient: string, target: Target) {
  if (actionProgress(key) === "saved") return null;
  const token = crypto.randomUUID();
  try {
    sessionStorage.setItem("form:" + token, JSON.stringify({ key, patient, target }));
    sessionStorage.setItem("progress:" + key, "opened");
  } catch { /* The native form can still be used. */ }
  return token;
}

export function reportAction(token: string | null, patient: string | null | undefined, target: Target, status: "saved" | "failed") {
  if (!token || !patient) return;
  try {
    const entry = JSON.parse(sessionStorage.getItem("form:" + token) ?? "null");
    if (!entry || entry.patient !== patient || entry.target !== target || typeof entry.key !== "string" ||
        actionProgress(entry.key) === "saved") return;
    sessionStorage.setItem("progress:" + entry.key, status);
    if (status === "saved") sessionStorage.removeItem("form:" + token);
    window.dispatchEvent(new Event(progressEvent));
  } catch { /* Never fail a clinical mutation on UI state. */ }
}
