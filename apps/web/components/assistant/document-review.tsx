"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { notifyAssistantPatientSelected } from "@/lib/assistant/voice-handoff";
import { useUnsavedChangesGuard } from "@/lib/use-unsaved-changes-guard";
import { documentChartText, documentImportPlanSchema, type DocumentImportPlan } from "@/lib/assistant/document-import";
import { documentDestination, type AssistantProposal } from "@/lib/assistant/proposal";
import { documentReviewNeedsAttention } from "@/lib/assistant/document-session";

type EditablePlan = Omit<DocumentImportPlan, "destination"> & { destination: DocumentImportPlan["destination"] | "" };

export function DocumentReview({ proposal, userId, onDraftActive, inputBusy }: { proposal: AssistantProposal | null; userId: string; onDraftActive: (value: boolean) => void; inputBusy: boolean }) {
  const t = useTranslations("floatingAssistant");
  const locale = useLocale();
  const [draftId, setDraftId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [plan, setPlan] = useState<EditablePlan | null>(null);
  const [query, setQuery] = useState("");
  const [patientLabel, setPatientLabel] = useState("");
  const [error, setError] = useState("");
  const key = `assistant-document-draft:${userId}`;
  const active = trpc.assistantDocuments.active.useQuery(undefined, { retry: false });
  const draft = trpc.assistantDocuments.get.useQuery({ id: draftId ?? "00000000-0000-4000-8000-000000000000" }, { enabled: !!draftId, retry: false });
  const search = trpc.assistantRegistration.search.useMutation();
  const stage = trpc.assistantDocuments.preview.useMutation();
  const confirm = trpc.assistantDocuments.confirm.useMutation();
  const discard = trpc.assistantDocuments.discard.useMutation();
  const utils = trpc.useUtils();
  useEffect(() => { try { setDraftId(localStorage.getItem(key)); } catch {} setLoaded(true); }, [key]);
  useEffect(() => { if (loaded && !draftId && active.data?.id) { setDraftId(active.data.id); try { localStorage.setItem(key, active.data.id); } catch {} } }, [loaded, draftId, active.data?.id, key]);
  const editablePending = Boolean(plan) && !draftId;
  useEffect(() => { onDraftActive(documentReviewNeedsAttention(Boolean(plan), draftId, draft.data?.status)); }, [plan, draftId, draft.data?.status, onDraftActive]);
  useUnsavedChangesGuard(editablePending, t("docLeave"));
  function remember(id: string | null) { setDraftId(id); try { if (id) localStorage.setItem(key, id); else localStorage.removeItem(key); } catch {} }
  function chooseDocument(doc: AssistantProposal["documents"][number]) {
    const destination = documentDestination(doc.type);
    setPlan({ patientId: "", language: (["uk", "ro", "it", "es-419"].includes(locale) ? locale : "en") as DocumentImportPlan["language"], destination: destination === "unclassified" ? "" : destination, title: doc.title, sourceDate: doc.sourceDate ?? "", findings: doc.findings.map(f => ({ label: f.label, value: f.value, unit: f.unit ?? "", reference: f.reference ?? "", page: f.page })), uncertainty: doc.uncertainty.join("\n") });
    setPatientLabel(""); setQuery(doc.patientName ?? ""); setError("");
  }
  async function review() {
    setError(""); const parsed = documentImportPlanSchema.safeParse(plan);
    if (!parsed.success) { setError(t("docInvalid")); return; }
    try { const result = await stage.mutateAsync(parsed.data); remember(result.id); await utils.assistantDocuments.active.invalidate(); }
    catch { setError(t("docFailed")); }
  }
  async function finish() { if (!draftId) return; setError(""); try { const result = await confirm.mutateAsync({ id: draftId }); notifyAssistantPatientSelected(result.patientId); await draft.refetch(); await utils.assistantDocuments.active.invalidate(); } catch { setError(t("docFailed")); await draft.refetch(); } }
  async function edit() { if (!draftId) return; setError(""); try { const result = await discard.mutateAsync({ id: draftId }); if (result.status === "completed") { await draft.refetch(); return; } if (draft.data?.status === "pending") { setPlan(draft.data.plan); setPatientLabel(`${draft.data.patient.name} · ${draft.data.patient.firstName} ${draft.data.patient.lastName}`); } remember(null); await utils.assistantDocuments.active.invalidate(); } catch { setError(t("docFailed")); } }
  const pending = draft.data?.status === "pending" ? draft.data : null;
  const done = draft.data?.status === "completed" ? draft.data : null;
  const busy = stage.isPending || confirm.isPending || discard.isPending;
  if (!proposal?.documents.length && !draftId && !plan) return null;
  return <section className="space-y-2 rounded-lg border p-3 text-sm" aria-label={t("docImportTitle")}>
    <h3 className="font-semibold">{t("docImportTitle")}</h3>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {draftId && draft.isLoading && <p>{t("regLoading")}</p>}
    {draftId && (draft.error || draft.data?.status === "expired") && <button type="button" className="underline" onClick={() => remember(null)}>{t("regClear")}</button>}
    {done && <div><p>{t("docSaved")}</p><Link className="underline" href={`/patients/${done.result.patientId}`}>{t("regOpenPatient")}</Link><button type="button" className="ml-2 underline" onClick={() => { remember(null); setPlan(null); }}>{t("docNext")}</button></div>}
    {pending && <div className="space-y-2"><p className="font-semibold">{t("regReview")}</p><p>{t("regPatient")}: {pending.patient.name} · {pending.patient.firstName} {pending.patient.lastName} · {pending.patient.species} {pending.patient.breed} {pending.patient.dob} · {pending.patient.status}</p><p>{t("destination")}: {pending.plan.destination === "lab_results" ? t("labResults") : t("medicalRecord")}</p><p>{t("docCurrentDate")}</p><p>{t("docOriginalNotSaved")}</p><pre className="whitespace-pre-wrap break-words">{documentChartText(pending.plan)}</pre><p className="font-medium">{t("docNoteAction")}</p>{pending.plan.destination === "lab_results" && <><p className="font-medium">{t("docLabActions")}</p><ul className="list-inside list-disc">{pending.plan.findings.filter(f => f.value).map((f, index) => <li key={index}>{pending.plan.title}: {f.label} — {f.value} {f.unit}</li>)}</ul><p>{t("docLabNote")}</p></>}{pending.changed && <p role="alert" className="text-destructive">{t("regChanged")}</p>}<button type="button" className="rounded bg-primary px-3 py-2 text-primary-foreground" disabled={busy || inputBusy || pending.changed} onClick={() => void finish()}>{t("regConfirm")}</button><button type="button" className="ml-2 underline" disabled={busy} onClick={() => void edit()}>{t("regEdit")}</button><button type="button" className="ml-2 underline" disabled={busy} onClick={async () => { if (!draftId || !window.confirm(t("docDiscardConfirm"))) return; try { const result = await discard.mutateAsync({ id: draftId }); if (result.status === "completed") { await draft.refetch(); return; } remember(null); setPlan(null); setPatientLabel(""); setError(""); await utils.assistantDocuments.active.invalidate(); } catch { setError(t("docFailed")); } }}>{t("docDiscard")}</button></div>}
    {!draftId && <div className="space-y-2"><p>{t("docPickOne")}</p>{proposal?.documents.map((doc, i) => <button key={i} type="button" className="block w-full rounded border p-2 text-left" onClick={() => chooseDocument(doc)}>{t("documentNumber")} {doc.fileNumber}: {doc.title}{doc.patientName ? ` · ${doc.patientName}` : ""}</button>)}
      {plan && <div className="space-y-2">
        <p>{t("docVerifyOriginal")}</p><label className="block">{t("regSearch")}<input className="w-full rounded border bg-background p-1" value={query} onChange={e => setQuery(e.target.value)} /></label><button type="button" className="underline" disabled={query.trim().length < 2 || search.isPending} onClick={() => search.mutate({ query: query.trim() })}>{t("regSearch")}</button>
        {search.variables?.query === query.trim() && search.data?.patientMatches.map(p => <button type="button" key={p.id} className="block w-full rounded border p-1 text-left" onClick={() => { setPlan({ ...plan, patientId: p.id }); setPatientLabel(`${p.name} · ${p.firstName} ${p.lastName}`); }}>{p.name} · {p.firstName} {p.lastName} · {p.species} {p.breed} {p.dob}</button>)}
        <p>{t("regPatient")}: {patientLabel || t("regNotChosen")}</p>
        <label className="block">{t("destination")}<select className="w-full rounded border bg-background p-1" value={plan.destination} onChange={e => setPlan({ ...plan, destination: e.target.value as EditablePlan["destination"] })}><option value="">{t("regNotChosen")}</option><option value="lab_results">{t("labResults")}</option><option value="medical_record">{t("medicalRecord")}</option></select></label>
        <label className="block">{t("docTitle")}<input className="w-full rounded border bg-background p-1" value={plan.title} onChange={e => setPlan({ ...plan, title: e.target.value })} /></label>
        <label className="block">{t("documentSourceDate")}<input className="w-full rounded border bg-background p-1" value={plan.sourceDate} onChange={e => setPlan({ ...plan, sourceDate: e.target.value })} /></label>
        {plan.findings.map((f, index) => <fieldset key={index} className="space-y-1 rounded border p-2"><legend>{index + 1}{f.page ? ` · ${t("docPage")} ${f.page}` : ""}</legend>{(["label", "value", "unit", "reference"] as const).map(field => <label key={field} className="block">{t(field === "label" ? "docLabel" : field === "value" ? "docValue" : field === "unit" ? "docUnit" : "docReference")}<input className="w-full rounded border bg-background p-1" value={f[field]} onChange={e => setPlan({ ...plan, findings: plan.findings.map((item, i) => i === index ? { ...item, [field]: e.target.value } : item) })} /></label>)}<button type="button" className="underline" onClick={() => setPlan({ ...plan, findings: plan.findings.filter((_, i) => i !== index) })}>{t("remove")}</button></fieldset>)}
        <button type="button" className="underline" onClick={() => setPlan({ ...plan, findings: [...plan.findings, { label: "", value: "", unit: "", reference: "", page: null }] })}>{t("docAddFinding")}</button><label className="block">{t("uncertain")}<textarea className="w-full rounded border bg-background p-1" value={plan.uncertainty} onChange={e => setPlan({ ...plan, uncertainty: e.target.value })} /></label>
        <button type="button" className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50" disabled={busy || inputBusy || !plan.patientId} onClick={() => void review()}>{t("regPreview")}</button>
        <button type="button" className="ml-2 underline" disabled={busy} onClick={() => { if (window.confirm(t("docDiscardConfirm"))) { setPlan(null); setPatientLabel(""); setQuery(""); setError(""); } }}>{t("docDiscard")}</button>
      </div>}
    </div>}
  </section>;
}
