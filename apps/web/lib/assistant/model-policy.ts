/** The base model and Scribe audio selection remain owned by OpenVPM. */
export function assistantModel(base: string, documents: boolean, env = process.env) {
  if (documents) return env.AI_DOCUMENT_MODEL?.trim() || base;
  const commandDefault = base === "gemini-3.5-flash" ? "gemini-3.1-flash-lite" : base;
  return env.AI_COMMAND_MODEL?.trim() || commandDefault;
}
