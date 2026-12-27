import type { useDocumentReview } from "./use-document-review";

export function FindingsEditor({ model }: { model: ReturnType<typeof useDocumentReview> }) {
  const {
    inputBusy,
    t,
    plan,
    setPlan,
    setPage,
    row,
    setRow,
    spoken,
    setSpoken,
    recorder,
    replacement,
    busy,
  } = model;
  if (!plan) return null;
  return (
    <>
      {plan.findings.map((f, index) => (
        <fieldset onFocus={() => setPage(f.page)} key={index} className="space-y-1 rounded border p-2">
          <legend>
            {index + 1}
            {f.page ? ` · ${t("docPage")} ${f.page}` : ""}
          </legend>
          {row === null ? (
            <button
              type="button"
              className="underline"
              disabled={busy || inputBusy}
              onClick={() => {
                if (!window.confirm(t("consent"))) return;
                setRow(index);
                setSpoken("");
                void recorder.start();
              }}
            >
              {t("dictateValue")}
            </button>
          ) : (
            row === index && (
              <div>
                {recorder.busy && (
                  <button type="button" onClick={recorder.stop}>
                    {t("stop")}
                  </button>
                )}
                {recorder.failed && (
                  <button type="button" onClick={recorder.retry}>
                    {t("retry")}
                  </button>
                )}
                <p>{recorder.error || spoken}</p>
                {replacement && (
                  <button
                    type="button"
                    disabled={recorder.busy || !!recorder.failed}
                    onClick={() => {
                      setPlan({
                        ...plan,
                        findings: plan.findings.map((item, i) =>
                          i === index ? { ...item, value: replacement } : item,
                        ),
                      });
                      setRow(null);
                      setSpoken("");
                    }}
                  >
                    {t("applyValue")} · {replacement}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    recorder.reset();
                    setRow(null);
                    setSpoken("");
                  }}
                >
                  {t("docDiscard")}
                </button>
              </div>
            )
          )}
          {(["label", "value", "unit", "reference"] as const).map((field) => (
            <label key={field} className="block">
              {t(
                field === "label"
                  ? "docLabel"
                  : field === "value"
                    ? "docValue"
                    : field === "unit"
                      ? "docUnit"
                      : "docReference",
              )}
              <input
                className="w-full rounded border bg-background p-1"
                value={f[field]}
                onChange={(e) =>
                  setPlan({
                    ...plan,
                    findings: plan.findings.map((item, i) =>
                      i === index ? { ...item, [field]: e.target.value } : item,
                    ),
                  })
                }
              />
            </label>
          ))}
          <button
            type="button"
            className="underline"
            disabled={busy}
            onClick={() =>
              setPlan({
                ...plan,
                findings: plan.findings.filter((_, i) => i !== index),
              })
            }
          >
            {t("remove")}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="underline"
        disabled={busy}
        onClick={() =>
          setPlan({
            ...plan,
            findings: [
              ...plan.findings,
              {
                label: "",
                value: "",
                unit: "",
                reference: "",
                page: null,
              },
            ],
          })
        }
      >
        {t("docAddFinding")}
      </button>
    </>
  );
}
