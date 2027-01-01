"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Loader2, Sparkles } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { FormRunner, type FormRunnerResult } from "@/components/forms/form-runner";

/**
 * Check a paper copy before it joins the inbox: the scan beside the form's
 * questions, filled in with what AI read from the page (or blank to type in).
 */
export default function PaperFormPage() {
  const tr = useTranslations("formsPaperUploadId");
  const uploadId = useParams().uploadId as string;
  const router = useRouter();
  const utils = trpc.useUtils();
  const save = trpc.forms.savePaper.useMutation();
  type Read = Awaited<ReturnType<typeof utils.client.forms.readPaper.mutate>>;
  const [data, setData] = useState<Read | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(true);
  const started = useRef(false);

  // Reading a page is an AI action, so it runs once per visit, not per render.
  const runRead = useCallback(
    async (useAi: boolean) => {
      setReading(true);
      setError(null);
      try {
        setData(await utils.client.forms.readPaper.mutate({ uploadId, read: useAi }));
      } catch (problem) {
        setError((problem as Error).message);
      } finally {
        setReading(false);
      }
    },
    [uploadId, utils],
  );
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void runRead(true);
  }, [runRead]);

  const scanUrl = `/api/forms/uploads/${uploadId}`;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <Link href="/forms" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> {tr("forms")}
        </Link>
        <h1 className="font-heading text-2xl font-semibold">{tr("checkAPaperForm")}</h1>
        <p className="text-sm text-muted-foreground">
          {data?.read
            ? tr("aIReadThePageIntoTheForm")
            : tr("typeTheAnswersFromThePageThen")}
        </p>
      </div>

      {reading ? (
        <div className="flex items-center gap-3 rounded-xl border bg-card p-6 text-sm">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
          {tr("readingThePage")}
        </div>
      ) : error ? (
        <div className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <p>{error}</p>
          <button
            type="button"
            className="font-medium text-primary hover:underline"
            onClick={() => void runRead(false)}
          >
            {tr("typeTheAnswersInInstead")}
          </button>
        </div>
      ) : data ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <section aria-label={tr("scan")} className="lg:sticky lg:top-4 lg:self-start">
            <div className="overflow-hidden rounded-xl border bg-muted/30">
              {data.scan.mimeType === "application/pdf" ? (
                <iframe src={scanUrl} title={data.scan.name} className="h-[75vh] w-full bg-white" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={scanUrl} alt={tr("scan2", { name: String(data.scan.name) })} className="max-h-[75vh] w-full object-contain" />
              )}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{data.scan.name}</p>
          </section>
          <section aria-label={tr("answers")} className="space-y-3">
            {data.read ? (
              <p className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {tr("readByAICheckBeforeSaving")}
              </p>
            ) : null}
            <div className="rounded-xl border bg-gray-50 p-4">
              <FormRunner
                form={data.form}
                clinic={{ name: "", phone: "", email: "", logoUrl: null }}
                showHeader={false}
                initialAnswers={data.answers}
                submitLabel={tr("saveToInbox")}
                confirmOnSend={false}
                onSubmit={async ({ answers }): Promise<FormRunnerResult> => {
                  try {
                    const saved = await save.mutateAsync({ uploadId, answers });
                    await utils.forms.submissions.invalidate();
                    await utils.forms.newCount.invalidate();
                    router.push(`/forms/submissions/${saved.id}`);
                    return { ok: true };
                  } catch (error) {
                    return { ok: false, message: (error as Error).message };
                  }
                }}
              />
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
