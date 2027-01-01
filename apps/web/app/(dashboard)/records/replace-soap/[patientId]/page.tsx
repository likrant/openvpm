"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  AlertCircle,
  ArrowLeft,
  FilePenLine,
  Loader2,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  CLINICAL_CORRECTION_REASON_MAX_LENGTH,
  isClinicalCorrectionReasonValid,
} from "@/lib/records/clinical-correction-policy";
import { hasSoapContent, soapLengthMessage } from "@/lib/records/soap-content";
import {
  hasUnresolvedSoapTemplatePrompts,
  hasUnresolvedScribeReviewMarkers,
  SCRIBE_REVIEW_MARKER_MESSAGE,
} from "@/lib/records/soap-templates";
import { trpc } from "@/lib/trpc";

const SoapNoteEditor = dynamic(
  () =>
    import("@/components/SoapNoteEditor").then((mod) => mod.SoapNoteEditor),
  { ssr: false },
);

type Sections = {
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
};

function canReplaceSoap(role?: string | null): boolean {
  return role === "admin" || role === "veterinarian";
}

function fingerprint(reason: string, sections: Sections): string {
  return JSON.stringify({ reason, ...sections });
}

export default function ReplaceSoapNotePage() {
  const tr = useTranslations("recordsReplaceSoapPatientId");
  const params = useParams<{ patientId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data: session, status } = useSession();
  const allowed = canReplaceSoap(session?.user?.role);
  const sourceNoteId = searchParams.get("sourceNoteId") ?? "";
  const returnTarget = searchParams.get("return");
  const returnPath =
    returnTarget === "records"
      ? `/records?patientId=${encodeURIComponent(params.patientId)}&tab=soap`
      : `/patients/${encodeURIComponent(params.patientId)}`;

  const patient = trpc.patients.getById.useQuery(
    { id: params.patientId },
    { enabled: allowed && Boolean(params.patientId) },
  );
  const notes = trpc.records.listSoapNotes.useQuery(
    { patientId: params.patientId },
    { enabled: allowed && Boolean(params.patientId) && Boolean(sourceNoteId) },
  );
  const source = notes.data?.find((note) => note.id === sourceNoteId) ?? null;

  const [sections, setSections] = useState<Sections>({
    subjective: "",
    objective: "",
    assessment: "",
    plan: "",
  });
  const [reason, setReason] = useState("");
  const [initialized, setInitialized] = useState(false);
  const initialFingerprint = useRef("");
  const operationId = useRef<string | null>(null);

  useEffect(() => {
    if (!source || initialized) return;
    const nextSections = {
      subjective: source.subjective ?? "",
      objective: source.objective ?? "",
      assessment: source.assessment ?? "",
      plan: source.plan ?? "",
    };
    const nextReason = source.correctionReason ?? "";
    setSections(nextSections);
    setReason(nextReason);
    initialFingerprint.current = fingerprint(nextReason, nextSections);
    setInitialized(true);
  }, [initialized, source]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (
        !initialized ||
        fingerprint(reason, sections) === initialFingerprint.current
      ) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [initialized, reason, sections]);

  useEffect(() => {
    const guardLinkNavigation = (event: MouseEvent) => {
      if (
        !initialized ||
        fingerprint(reason, sections) === initialFingerprint.current ||
        !(event.target instanceof Element) ||
        !event.target.closest("a[href]")
      ) {
        return;
      }
      if (!window.confirm(tr("discardTheReplacementSOAPChangesOnThis"))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("click", guardLinkNavigation, true);
    return () => document.removeEventListener("click", guardLinkNavigation, true);
  }, [initialized, reason, sections]);

  const replace = trpc.records.replaceSoapNote.useMutation({
    onSuccess: async (replacement) => {
      initialFingerprint.current = fingerprint(reason, sections);
      toast.success(tr("replacementSOAPFinalizedOriginalRetainedInHistory"), {
        description:
          tr("reviewTheSignedDischargeSeparatelyIfOwner"),
      });
      router.push(`${returnPath}#soap-note-${replacement.id}`);
    },
    onError: (error) => toast.error(error.message),
  });

  const hasContent = hasSoapContent(sections);
  const unresolvedPrompts = hasUnresolvedSoapTemplatePrompts(sections);
  const needsReview = hasUnresolvedScribeReviewMarkers(sections);
  const tooLong = soapLengthMessage(sections);
  const valid =
    hasContent &&
    !needsReview &&
    !unresolvedPrompts &&
    !tooLong &&
    isClinicalCorrectionReasonValid(reason);
  const leaveEditor = () => {
    if (
      initialized &&
      fingerprint(reason, sections) !== initialFingerprint.current &&
      !window.confirm(tr("discardTheReplacementSOAPChangesOnThis"))
    ) {
      return;
    }
    router.push(returnPath);
  };

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {tr("checkingAccess")}
      </div>
    );
  }
  if (!allowed) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title={tr("accessDenied")}
        description={tr("onlyVeterinariansAndAdministratorsCanReplaceFinalized")}
        action={{ label: tr("backToChart"), onClick: () => router.push(returnPath) }}
      />
    );
  }
  if (!sourceNoteId) {
    return (
      <EmptyState
        icon={AlertCircle}
        title={tr("chooseASOAPNote")}
        description={tr("openTheFinalizedNoteFromThePatient")}
        action={{ label: tr("backToChart"), onClick: () => router.push(returnPath) }}
      />
    );
  }
  if (patient.isLoading || notes.isLoading || !initialized) {
    if (patient.error || notes.error || (!notes.isLoading && !source)) {
      return (
        <EmptyState
          icon={AlertCircle}
          title={tr("unableToLoadTheSourceSOAP")}
          description={patient.error?.message ?? notes.error?.message ?? tr("theFinalizedSourceNoteIsUnavailableIn")}
          action={{ label: tr("backToChart"), onClick: () => router.push(returnPath) }}
        />
      );
    }
    return (
      <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {tr("loadingSignedSOAP")}
      </div>
    );
  }
  if (!source || source.status !== "finalized") {
    return (
      <EmptyState
        icon={AlertCircle}
        title={tr("finalizedSourceRequired")}
        description={tr("onlyFinalizedSOAPNotesCanBeReplaced")}
        action={{ label: tr("backToChart"), onClick: () => router.push(returnPath) }}
      />
    );
  }
  if (source.replacementSoapNoteId) {
    return (
      <EmptyState
        icon={FilePenLine}
        title={tr("replacementAlreadyFinalized")}
        description={tr("thisSourceAlreadyHasASignedReplacement")}
        action={{ label: tr("viewChart"), onClick: () => router.push(returnPath) }}
      />
    );
  }

  const updateSection = (key: keyof Sections, value: string) =>
    setSections((current) => ({ ...current, [key]: value }));

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Button variant="ghost" size="sm" onClick={leaveEditor}>
        <ArrowLeft className="mr-2 h-4 w-4" /> {tr("backToChart")}
      </Button>

      <div>
        <h1 className="font-heading text-2xl font-semibold">
          {tr("replaceFinalizedSOAP")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr("patient")} {patient.data?.name ?? tr("unknownPatient")}
        </p>
      </div>

      <div role="alert" className="rounded-lg border border-amber-400/60 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
        <p className="font-semibold">{tr("thisCreatesANewSignedClinicalRecord")}</p>
        <p className="mt-1">
          {tr("theOriginalRemainsPermanentlyVisibleAsEntered")}
        </p>
        <p className="mt-2 font-medium">
          {tr("thisPageIsNotAnAutosavedDraft")}
        </p>
      </div>

      <div className="rounded-lg border border-border bg-card p-5">
        <label htmlFor="soap-correction-reason" className="text-sm font-semibold">
          {tr("permanentCorrectionReason")}
        </label>
        <Textarea
          id="soap-correction-reason"
          className="mt-2 bg-background"
          rows={4}
          maxLength={CLINICAL_CORRECTION_REASON_MAX_LENGTH}
          value={reason}
          disabled={Boolean(source.correctionId)}
          placeholder={tr("requiredExplainWhyTheOriginalSignedNote")}
          onChange={(event) => setReason(event.currentTarget.value)}
        />
        {source.correctionId ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {tr("thisReasonIsAlreadyPermanentChartHistory")}
          </p>
        ) : null}
      </div>

      {(
        [
          ["Subjective", "subjective"],
          ["Objective", "objective"],
          ["Assessment", "assessment"],
          ["Plan", "plan"],
        ] as const
      ).map(([label, key]) => (
        <section key={key}>
          <h2 className="mb-2 text-sm font-semibold">{label}</h2>
          <SoapNoteEditor
            value={sections[key]}
            onChange={(value) => updateSection(key, value)}
            placeholder={tr("enterCorrectedDocumentation", { value: String(label.toLowerCase()) })}
          />
        </section>
      ))}

      {needsReview ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {SCRIBE_REVIEW_MARKER_MESSAGE}
        </p>
      ) : null}
      {unresolvedPrompts ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {tr("replaceOrDeleteEveryBracketedTemplatePrompt")}
        </p>
      ) : null}
      {tooLong ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {tooLong}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-5">
        <Button variant="outline" disabled={replace.isPending} onClick={leaveEditor}>
          {tr("cancel")}
        </Button>
        <Button
          disabled={!valid || replace.isPending}
          onClick={() => {
            if (
              !window.confirm(
                tr("finalizeThisReplacementSOAPNowItCannot"),
              )
            ) {
              return;
            }
            operationId.current ??= crypto.randomUUID();
            replace.mutate({
              patientId: params.patientId,
              sourceNoteId: source.id,
              operationId: operationId.current,
              reason: reason.trim(),
              ...sections,
            });
          }}
        >
          {replace.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <FilePenLine className="mr-2 h-4 w-4" />
          )}
          {replace.isPending ? tr("finalizing") : tr("finalizeReplacement")}
        </Button>
      </div>
    </div>
  );
}
