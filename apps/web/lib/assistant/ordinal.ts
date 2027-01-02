// The model interprets spoken ordinals. Only a single bounded position may
// reach the confirmation button, even when a recording spans multiple clips.
export function ordinalIndex(
  text: string,
  _type: "patient" | "slot",
  size: number,
) {
  const position = Number(text);
  return /^[1-9]\d*$/.test(text) &&
    Number.isSafeInteger(position) &&
    position <= size
    ? position - 1
    : -1;
}

export function checkedPosition(
  position: number | null | undefined,
  type: "patient" | "slot",
  size: number,
) {
  if (position == null || ordinalIndex(String(position), type, size) < 0)
    return "?";
  return String(position);
}
