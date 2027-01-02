"use client";
import { scribeRolloutEnabled } from "@/lib/scribe/availability";
import { ordinalIndex } from "@/lib/assistant/ordinal";
import { useOrdinalPicker } from "./use-ordinal-picker";
export function OrdinalPicker(props: Parameters<typeof useOrdinalPicker>[0]) {
  const { type, labels, choose, disabled, t, v, text, setText, snapshot, setSnapshot, recorder } =
    useOrdinalPicker(props);
  if (!scribeRolloutEnabled() || !labels.length) return null;
  const index = snapshot === JSON.stringify(labels) ? ordinalIndex(text, type, labels.length) : -1;
  return (
    <div className="space-y-1">
      {recorder.busy ? (
        <button type="button" onClick={recorder.stop}>
          {t("stop")}
        </button>
      ) : (
        <button
          type="button"
          className="underline"
          disabled={disabled}
          onClick={() => {
            if (!window.confirm(t("consent"))) return;
            recorder.reset();
            setText("");
            setSnapshot(JSON.stringify(labels));
            void recorder.start();
          }}
        >
          {v("sayNumber")}
        </button>
      )}
      {recorder.error && <p role="alert">{recorder.error}</p>}
      {!recorder.busy &&
        !recorder.error &&
        !!text &&
        (index < 0 ? (
          <p role="alert">{v("repeatChoice")}</p>
        ) : (
          <button
            type="button"
            className="block rounded border p-2"
            disabled={disabled}
            onClick={() => {
              if (snapshot !== JSON.stringify(labels)) return;
              setText("");
              choose(index);
            }}
          >
            {v("confirmChoice")} · {labels[index]}
          </button>
        ))}
    </div>
  );
}
