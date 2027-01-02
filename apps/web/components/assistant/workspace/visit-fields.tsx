import { visitDurations } from "@/lib/assistant/plan";
import { useTranslations } from "next-intl";
import { type useSchedule, localTime } from "./use-schedule";
import { input } from "./styles";
import type { Preview } from "./model";

export function VisitFields({
  schedule: s,
}: {
  schedule: ReturnType<typeof useSchedule>;
}) {
  const t = useTranslations("schedule");
  const a = useTranslations("floatingAssistant");
  return (
    <div className="space-y-2">
      {s.booking && (
        <>
          <label className="block">
            {t("clinicLocation")}
            <select
              className={input}
              value={s.locationId}
              onChange={(e) => s.changeLocation(e.target.value)}
            >
              <option value="">{t("selectLocation")}</option>
              {s.locations?.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t("date")}
            <input
              type="date"
              className={input}
              value={s.date}
              onChange={(e) => s.changeDate(e.target.value)}
            />
          </label>
          <label className="block">
            {t("durationMinutes")}
            <select
              className={input}
              value={s.durationMinutes}
              onChange={(e) => s.changeDuration(Number(e.target.value))}
            >
              {visitDurations.map((min) => (
                <option key={min}>{min}</option>
              ))}
            </select>
          </label>
        </>
      )}
      {s.failed ? (
        <p role="alert">{a("requestError")}</p>
      ) : s.loading ? (
        <p role="status">{t("loadingSchedule")}</p>
      ) : (
        s.timezone && (
          <label className="block">
            {s.booking ? t("startTime") : t("appointment")} · {s.timezone}
            <select
              className={input}
              value={s.choice}
              onChange={(e) => s.choose(e.target.value)}
            >
              <option value="">{a("regNotChosen")}</option>
              {s.booking
                ? s.available?.map((slot) => (
                    <option
                      key={slot.start.toISOString()}
                      value={slot.start.toISOString()}
                    >
                      {localTime(slot.start, s.timezone!)}
                    </option>
                  ))
                : s.options?.map((v) => (
                    <option key={v.id} value={v.id}>
                      {localTime(v.startTime, s.timezone!)} · {v.doctorName} ·{" "}
                      {t(`status.${v.status}`)} · {v.id.slice(-8)}
                    </option>
                  ))}
            </select>
            {s.options?.length === 0 && t("noAppointments")}
            {s.available?.length === 0 && <NoSlots />}
          </label>
        )
      )}
    </div>
  );
}
function NoSlots() {
  const w = useTranslations("workspace");
  return <p>{w("noSlots")}</p>;
}

export function VisitPreview({
  preview: { command: c, domain: d },
}: {
  preview: Preview;
}) {
  const t = useTranslations("schedule");
  if (!d.timezone) return null;
  if (c.kind === "appointment.create")
    return (
      <p>
        {d.location} · {localTime(c.startTime, d.timezone)} –{" "}
        {localTime(c.endTime, d.timezone)} · {d.timezone}
      </p>
    );
  if (c.kind === "appointment.start" && d.visit)
    return (
      <p>
        {localTime(d.visit.start, d.timezone)} · {d.timezone} ·{" "}
        {d.visit.id.slice(-8)} · {t(`status.${d.visit.status}`)} →{" "}
        {t(`status.${c.status}`)}
      </p>
    );
  return null;
}
