"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { AlertCircle, CalendarX2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { EmptyState } from "@/components/common/empty-state";
import { BOOKING_REASON_MAX_LENGTH } from "@/lib/booking/page-config";
import { FormSectionFields, formErrorKey } from "@/components/forms/form-fields";
import { formAccentStyle } from "@/components/forms/form-runner";
import { formIssues, formSnapshot, type FormAnswers } from "@/lib/forms";
import { preflightBookingIntakeNote } from "@/lib/forms/booking-intake";
import {
  PATIENT_SPECIES_OPTIONS,
  type PatientSpecies,
} from "@/lib/patients/species";

function dateInputValue(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export default function PublicBookingPage() {
  const tr = useTranslations("appBookSlug");
  const params = useParams();
  const slug = (params.slug as string) ?? "";
  const formId = useId();
  const typeFieldId = `${formId}-type`;
  const locationFieldId = `${formId}-location`;
  const dateFieldId = `${formId}-date`;
  const firstNameFieldId = `${formId}-first-name`;
  const lastNameFieldId = `${formId}-last-name`;
  const emailFieldId = `${formId}-email`;
  const phoneFieldId = `${formId}-phone`;
  const websiteFieldId = `${formId}-website`;
  const petNameFieldId = `${formId}-pet-name`;
  const speciesFieldId = `${formId}-species`;
  const reasonFieldId = `${formId}-reason`;

  const page = trpc.booking.getPage.useQuery({ slug }, { enabled: !!slug });
  const book = trpc.booking.book.useMutation();

  const [typeId, setTypeId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [petName, setPetName] = useState("");
  const [species, setSpecies] = useState<PatientSpecies>("canine");
  const [reason, setReason] = useState("");
  const [intakeAnswers, setIntakeAnswers] = useState<FormAnswers>({});
  // Intake errors show once the owner has tried to send.
  const [intakeChecked, setIntakeChecked] = useState(false);
  // Honeypot: hidden from humans, filled by bots.
  const [website, setWebsite] = useState("");

  const slots = trpc.booking.availableSlots.useQuery(
    { slug, date, typeId, locationId: locationId || undefined },
    { enabled: !!slug && !!date && !!typeId && !!locationId },
  );

  useEffect(() => {
    if (page.data?.locations.length === 1 && !locationId) {
      setLocationId(page.data.locations[0]!.id);
    }
  }, [locationId, page.data]);

  const dateBounds = useMemo(() => {
    if (!page.data) return null;
    const now = new Date();
    const max = new Date(
      now.getTime() + page.data.bookingWindowDays * 24 * 60 * 60 * 1000,
    );
    return { min: dateInputValue(now), max: dateInputValue(max) };
  }, [page.data]);

  if (page.isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-teal-600 border-t-transparent" />
      </div>
    );
  }

  if (page.error || !page.data) {
    return (
      <EmptyState
        className="py-16"
        icon={AlertCircle}
        title={tr("thisAppointmentRequestPageIsntAvailable")}
        description={tr("theLinkMayBeIncorrectOrOnline")}
      />
    );
  }

  const data = page.data;
  const accent = data.accentColor;
  const selectedType = data.types.find((t) => t.id === typeId);
  const selectedLocation = data.locations.find(
    (item) => item.id === locationId,
  );
  const intakeForm = data.intakeForm;
  const intakeIssues = intakeForm
    ? formIssues(intakeForm, { answers: intakeAnswers })
    : [];
  const intakeErrors: Record<string, string> = {};
  if (intakeChecked)
    for (const issue of intakeIssues)
      intakeErrors[formErrorKey(issue.section, issue.item, issue.field)] ??=
        issue.message;
  const appointmentNotePreflight = preflightBookingIntakeNote({
    reason: reason.trim(),
    snapshot:
      intakeForm && !intakeIssues.length
        ? formSnapshot(intakeForm, { answers: intakeAnswers })
        : [],
  });
  const intakeLengthError = appointmentNotePreflight.ok
    ? null
    : appointmentNotePreflight.message;
  const canSubmit = Boolean(
    date &&
    time &&
    typeId &&
    selectedLocation &&
    firstName.trim() &&
    lastName.trim() &&
    email.trim() &&
    petName.trim() &&
    reason.trim() &&
    appointmentNotePreflight.ok &&
    !book.isPending,
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    if (intakeIssues.length) {
      setIntakeChecked(true);
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>("[data-booking-intake] [aria-invalid='true']")
          ?.focus(),
      );
      return;
    }
    book.mutate({
      slug,
      typeId,
      locationId,
      date,
      time,
      contact: {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
      },
      pet: { name: petName.trim(), species },
      reason: reason.trim(),
      ...(intakeForm
        ? { intakeAnswers, intakeRevision: intakeForm.revision }
        : {}),
      website,
    });
  }

  if (book.data?.success) {
    return (
      <div className="rounded-2xl bg-white p-8 shadow-sm text-center">
        <div
          className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full text-white"
          style={{ backgroundColor: accent }}
        >
          <svg
            className="h-6 w-6"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth={2}
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M4.5 12.75l6 6 9-13.5"
            />
          </svg>
        </div>
        <h1 className="text-xl font-bold text-gray-900 mb-2">{tr("requestSent")}</h1>
        <p className="text-gray-600 max-w-sm mx-auto">{book.data.message}</p>
        <div className="mx-auto mt-5 max-w-sm rounded-xl border border-gray-200 bg-gray-50 p-4 text-left text-sm">
          <p className="mb-3 font-semibold text-gray-900">
            {tr("requestedNotYetConfirmed")}
          </p>
          <dl className="space-y-2 text-gray-600">
            <div className="flex justify-between gap-4">
              <dt>{tr("pet")}</dt>
              <dd className="font-medium text-gray-900">{petName}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>{tr("visit")}</dt>
              <dd className="font-medium text-gray-900">
                {selectedType?.name ?? tr("appointment")}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>{tr("preferredTime")}</dt>
              <dd className="font-medium text-gray-900">
                {date} {tr("at")} {time}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>{tr("clinic")}</dt>
              <dd className="text-right font-medium text-gray-900">
                {selectedLocation?.name ?? data.practice.name}
              </dd>
            </div>
          </dl>
        </div>
        <p className="text-gray-500 text-sm mt-4">
          {tr("weSentTheDetailsToTheClinic")}{" "}
          {data.practice.phone
            ? tr("call", { phone: String(data.practice.phone) })
            : tr("contactTheClinic")}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="rounded-2xl bg-white p-6 shadow-sm">
        <div className="flex items-center gap-4">
          {data.practice.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.practice.logoUrl}
              alt=""
              className="h-14 w-14 rounded-xl object-cover"
            />
          ) : (
            <div
              className="flex h-14 w-14 items-center justify-center rounded-xl text-xl font-bold text-white"
              style={{ backgroundColor: accent }}
            >
              {data.practice.name.charAt(0)}
            </div>
          )}
          <div>
            <h1 className="text-xl font-bold text-gray-900">
              {data.practice.name}
            </h1>
            <p className="text-sm text-gray-500">
              {[
                selectedLocation?.address ?? data.practice.address,
                data.practice.phone,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        </div>
        {data.welcomeText && (
          <p className="mt-4 text-sm text-gray-600">{data.welcomeText}</p>
        )}
      </header>

      <form
        onSubmit={submit}
        className="rounded-2xl bg-white p-6 shadow-sm space-y-5"
      >
        <div>
          <h2 className="text-base font-semibold text-gray-900">
            {tr("requestAnAppointment")}
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            {tr("chooseAPreferredTimeTheClinicWill")}
          </p>
        </div>

        {data.locations.length > 1 ? (
          <div>
            <label
              htmlFor={locationFieldId}
              className="block text-sm font-medium text-gray-700 mb-1.5"
            >
              {tr("clinicLocation")}
            </label>
            <select
              id={locationFieldId}
              value={locationId}
              onChange={(event) => {
                setLocationId(event.target.value);
                setTime("");
              }}
              required
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
            >
              <option value="" disabled>
                {tr("chooseALocation")}
              </option>
              {data.locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
            {selectedLocation?.address ? (
              <p className="mt-1 text-xs text-gray-500">
                {selectedLocation.address}
              </p>
            ) : null}
          </div>
        ) : data.locations[0] ? (
          <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">
            <span className="font-medium text-gray-800">
              {data.locations[0].name}
            </span>
            {data.locations[0].address ? ` · ${data.locations[0].address}` : ""}
          </p>
        ) : null}

        <div>
          <label
            htmlFor={typeFieldId}
            className="block text-sm font-medium text-gray-700 mb-1.5"
          >
            {tr("whatDoYouNeed")}
          </label>
          <select
            id={typeFieldId}
            value={typeId}
            onChange={(e) => {
              setTypeId(e.target.value);
              setTime("");
            }}
            required
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
          >
            <option value="" disabled>
              {tr("chooseAVisitType")}
            </option>
            {data.types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.durationMinutes} {tr("min")}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor={dateFieldId}
            className="block text-sm font-medium text-gray-700 mb-1.5"
          >
            {tr("pickADay")}
          </label>
          <input
            id={dateFieldId}
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setTime("");
            }}
            min={dateBounds?.min}
            max={dateBounds?.max}
            required
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
          />
        </div>

        {date && typeId && locationId && (
          <fieldset>
            <legend className="text-sm font-medium text-gray-700 mb-2">
              {tr("pickATime")}
            </legend>
            {slots.isLoading && (
              <p className="text-xs text-gray-500">{tr("checkingSuggestedTimes")}</p>
            )}
            {!slots.isLoading && slots.error && (
              <p className="text-xs text-red-600">
                {tr("suggestedTimesCouldNotBeLoadedPlease")}
              </p>
            )}
            {!slots.isLoading &&
              !slots.error &&
              slots.data &&
              slots.data.length === 0 && (
                <div className="flex items-center gap-2 text-xs text-gray-500">
                  <CalendarX2 className="h-4 w-4" />
                  {tr("noSuggestedRequestTimesThatDayTry")}
                </div>
              )}
            {!slots.isLoading &&
              !slots.error &&
              slots.data &&
              slots.data.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {slots.data.map((s) => {
                    const selected = time === s.time;
                    return (
                      <label key={s.iso} className="cursor-pointer">
                        <input
                          type="radio"
                          name={`${formId}-time`}
                          value={s.time}
                          checked={selected}
                          onChange={() => setTime(s.time)}
                          required
                          className="peer sr-only"
                        />
                        <span
                          className={`block rounded-md border px-3 py-1.5 text-sm transition-colors peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-teal-500 peer-focus-visible:ring-offset-2 ${
                            selected
                              ? "text-white"
                              : "border-gray-200 text-gray-600 hover:border-gray-400"
                          }`}
                          style={
                            selected
                              ? { backgroundColor: accent, borderColor: accent }
                              : undefined
                          }
                        >
                          {s.time}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
          </fieldset>
        )}

        <div className="border-t border-gray-100 pt-5 space-y-4">
          <p className="text-sm font-semibold text-gray-900">{tr("aboutYou")}</p>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label
                htmlFor={firstNameFieldId}
                className="block text-sm font-medium text-gray-700 mb-1.5"
              >
                {tr("firstName")}
              </label>
              <input
                id={firstNameFieldId}
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                required
                maxLength={128}
                autoComplete="given-name"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
            <div>
              <label
                htmlFor={lastNameFieldId}
                className="block text-sm font-medium text-gray-700 mb-1.5"
              >
                {tr("lastName")}
              </label>
              <input
                id={lastNameFieldId}
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                required
                maxLength={128}
                autoComplete="family-name"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label
                htmlFor={emailFieldId}
                className="block text-sm font-medium text-gray-700 mb-1.5"
              >
                {tr("email")}
              </label>
              <input
                id={emailFieldId}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                maxLength={255}
                autoComplete="email"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
            <div>
              <label
                htmlFor={phoneFieldId}
                className="block text-sm font-medium text-gray-700 mb-1.5"
              >
                {tr("phone")}{" "}
                <span className="text-gray-400 font-normal">{tr("optional")}</span>
              </label>
              <input
                id={phoneFieldId}
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={32}
                autoComplete="tel"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
          </div>

          {/* Honeypot: invisible to humans, present for bots. */}
          <div className="absolute -left-[9999px] top-auto" aria-hidden="true">
            <label htmlFor={websiteFieldId}>
              {tr("website")}
              <input
                id={websiteFieldId}
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label
                htmlFor={petNameFieldId}
                className="block text-sm font-medium text-gray-700 mb-1.5"
              >
                {tr("petsName")}
              </label>
              <input
                id={petNameFieldId}
                value={petName}
                onChange={(e) => setPetName(e.target.value)}
                required
                maxLength={128}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
            <div>
              <label
                htmlFor={speciesFieldId}
                className="block text-sm font-medium text-gray-700 mb-1.5"
              >
                {tr("petType")}
              </label>
              <select
                id={speciesFieldId}
                value={species}
                onChange={(e) => setSpecies(e.target.value as PatientSpecies)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              >
                {PATIENT_SPECIES_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor={reasonFieldId}
              className="block text-sm font-medium text-gray-700 mb-1.5"
            >
              {tr("whatsThisVisitAbout")}
            </label>
            <textarea
              id={reasonFieldId}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              rows={3}
              maxLength={BOOKING_REASON_MAX_LENGTH}
              placeholder={tr("tellUsALittleAboutWhatYour")}
              className="w-full resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
            />
          </div>

          {intakeForm ? (
            <fieldset
              data-booking-intake
              disabled={book.isPending}
              className="space-y-5 rounded-xl border border-gray-200 bg-gray-50/60 p-4"
              style={formAccentStyle(accent)}
              aria-labelledby={`${formId}-intake-title`}
            >
              <div>
                <p
                  id={`${formId}-intake-title`}
                  className="text-sm font-semibold text-gray-900"
                >
                  {intakeForm.title}
                </p>
                {intakeForm.intro ? (
                  <p className="mt-1 text-sm text-gray-500">
                    {intakeForm.intro}
                  </p>
                ) : null}
              </div>
              {intakeForm.sections.map((section) => (
                <div key={section.id} className="space-y-3">
                  {intakeForm.sections.length > 1 ? (
                    <p className="text-sm font-medium text-gray-800">
                      {section.title}
                    </p>
                  ) : null}
                  <FormSectionFields
                    section={section}
                    items={intakeAnswers[section.id] ?? []}
                    onChange={(items) =>
                      setIntakeAnswers((current) => ({
                        ...current,
                        [section.id]: items,
                      }))
                    }
                    errors={intakeErrors}
                    idPrefix={`${formId}-intake`}
                  />
                </div>
              ))}
              {intakeChecked && intakeIssues.length ? (
                <p className="text-sm text-red-600" role="alert">
                  {tr("checkTheHighlightedAnswers")}
                </p>
              ) : null}
            </fieldset>
          ) : null}
          {intakeLengthError ? (
            <p className="text-sm text-red-600" role="alert">
              {intakeLengthError}
            </p>
          ) : null}
        </div>

        {book.error && (
          <p className="text-sm text-red-600">{book.error.message}</p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 transition-opacity"
          style={{ backgroundColor: accent }}
        >
          {book.isPending
            ? tr("sendingRequest")
            : selectedType
              ? tr("request", { name: String(selectedType.name) })
              : tr("requestAppointment")}
        </button>
        <p className="text-center text-xs text-gray-400">
          {tr("preferToTalkToAPerson")}
          {data.practice.phone
            ? tr("call2", { phone: String(data.practice.phone) })
            : tr("contactTheClinic2")}
        </p>
      </form>
    </div>
  );
}
