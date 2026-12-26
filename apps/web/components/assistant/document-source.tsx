"use client";
import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";

export function fileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result.split(",")[1] ?? "") : reject(new Error("read"));
    reader.onerror = () => reject(new Error("read"));
    reader.readAsDataURL(file);
  });
}

export function DocumentSourcePreview({ files, page }: { files: File[]; page?: number | null }) {
  const t = useTranslations("floatingAssistant");
  const [angle, rotate] = useState(0);
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const selected = files[index] ?? files[0];
  useEffect(() => {
    if (!selected) { setPreview(null); return; }
    const objectUrl = URL.createObjectURL(selected);
    setPreview({ file: selected, url: objectUrl });
    return () => URL.revokeObjectURL(objectUrl);
  }, [selected]);
  if (!selected) return null;
  const url = preview?.file === selected ? preview.url : null;
  return <section className="space-y-2 rounded-lg border p-3 text-sm" aria-label={t("sourcePreviewTitle")}>
    <h3 className="font-semibold">{t("sourcePreviewTitle")}</h3>
    <p>{t("sourcePreviewWarning")}</p>
    <label className="block">{t("sourcePreviewChoose")}<select className="block w-full rounded border bg-background p-1" value={String(files.indexOf(selected))} onChange={event => setIndex(Number(event.target.value))}>{files.map((file, i) => <option key={i} value={String(i)}>{i + 1} · {file.name}</option>)}</select></label>
    {url && selected.type.startsWith("image/") ? <img style={{ transform: "rotate(" + angle + "deg)" }} src={url} alt={t("sourcePreviewTitle")} className="max-h-96 w-full object-contain" /> : null}
    {selected.type.startsWith("image/") && <button type="button" className="underline" onClick={() => rotate((angle+90)%360)}>{t("rotateSource")}</button>}
    {url && selected.type === "application/pdf" ? <a href={url + "#page=" + (page ?? 1)} target="_blank" rel="noopener noreferrer" className="underline">{t("sourcePreviewPdf")}</a> : null}
    {url && selected.type === "application/pdf" && <iframe className="h-72 w-full" sandbox="" title={t("sourcePreviewPdf")} src={url + "#page=" + (page ?? 1)} />}
    <p className="text-xs text-muted-foreground">{t("sourcePreviewMemory")}</p>
  </section>;
}


export async function fileFingerprint(file: File) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  return Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
}
