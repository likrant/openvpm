// Optional pointers only. Chat history belongs to the server.
export const chatKey = (userId: string) => "assistant-chat:" + userId;
type Pointer = "chat" | "patient" | "visit";
function storageKey(key: string, field: Pointer) {
  return field === "chat" ? key : key + "-" + field;
}
export function readPointer(key: string, field: Pointer) {
  try {
    return sessionStorage.getItem(storageKey(key, field));
  } catch {
    return null;
  }
}
export function savePointer(key: string, field: Pointer, id: string | null) {
  try {
    if (id) sessionStorage.setItem(storageKey(key, field), id);
    else sessionStorage.removeItem(storageKey(key, field));
  } catch {
    /* Continue in memory when session storage is disabled. */
  }
}
