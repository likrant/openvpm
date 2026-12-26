"use client";
import { useEffect, useRef } from "react";
import type { VoiceCommand } from "./voice-command";

/** Ephemeral in-memory handoff; personal fields never enter URLs or storage. */
export type VoiceHandoffCommand = VoiceCommand & { contextPatientId?: string | null };
let pending: { command: VoiceHandoffCommand; expiresAt: number } | null = null;
let dirty: (() => boolean) | null = null;
const eventName = "openvpm-voice-command";
export function dispatchVoiceCommand(command: VoiceHandoffCommand) { pending = { command, expiresAt: Date.now() + 60000 }; window.dispatchEvent(new Event(eventName)); }
export function clearVoiceCommand() { pending = null; }
export function hasUnsavedVoiceForm() { return dirty?.() ?? false; }
export function useVoiceFormDirty(isDirty: boolean) {
  const ref = useRef(isDirty); ref.current = isDirty;
  useEffect(() => { const check = () => ref.current; dirty = check; return () => { if (dirty === check) dirty = null; }; }, []);
}
export function useVoiceCommand(kinds: VoiceCommand["kind"][], callback: (command: VoiceHandoffCommand) => void) {
  const callbackRef = useRef(callback); callbackRef.current = callback;
  const key = kinds.join(",");
  useEffect(() => {
    const apply = () => { if (pending && pending.expiresAt <= Date.now()) pending = null; if (pending && key.split(",").includes(pending.command.kind)) { const command = pending.command; pending = null; callbackRef.current(command); } };
    window.addEventListener(eventName, apply); apply();
    return () => window.removeEventListener(eventName, apply);
  }, [key]);
}
/** Preserve fields unless a user explicitly permits replacement. */
export function mergeVoiceFields<T extends object>(current: T, values: Partial<T>, confirmReplace: () => boolean): T {
  const entries = Object.entries(values).filter(([, value]) => typeof value === "string" && value.trim());
  const conflicts = entries.some(([key, value]) => { const old = (current as Record<string, unknown>)[key]; return typeof old === "string" && !!old.trim() && old !== value; });
  if (conflicts && !confirmReplace()) return current;
  return { ...current, ...Object.fromEntries(entries) };
}

/** Issued only after the clinician selects a patient in the existing UI. */
export function notifyAssistantPatientSelected(patientId: string | null) {
  window.dispatchEvent(new CustomEvent("openvpm-assistant-patient", { detail: patientId }));
}


/** Local UI status only; it does not assert which patient a document belongs to. */
let assistantDocumentPending = false;
const documentPendingEvent = "openvpm-assistant-document-pending";
export function setAssistantDocumentPending(pending: boolean) {
  assistantDocumentPending = pending;
  window.dispatchEvent(new Event(documentPendingEvent));
}
export function getAssistantDocumentPending() { return assistantDocumentPending; }
export function subscribeAssistantDocumentPending(listener: () => void) {
  window.addEventListener(documentPendingEvent, listener);
  return () => window.removeEventListener(documentPendingEvent, listener);
}
