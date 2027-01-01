import { useTranslations } from "next-intl";
import { WEBHOOK_EVENT_DEFINITIONS } from "@/lib/webhook-events";

export default function AIIntegrationDocs() {
  const describeEvent = useTranslations("webhookDescriptions");
  const tr = useTranslations("appApiDocsAi");
  return (
    <div className="min-h-screen bg-gray-50">
      <div className="mx-auto max-w-4xl px-4 py-10 [overflow-wrap:anywhere] sm:px-6 sm:py-16">
        {/* Header */}
        <div className="mb-12">
          <p className="mb-2 text-sm font-semibold uppercase tracking-wider text-teal-600">
            {tr("developerDocumentation")}
          </p>
          <h1 className="mb-4 text-3xl font-bold sm:text-4xl text-gray-900">
            {tr("guideTitle")}
          </h1>
          <p className="text-lg text-gray-600">
            {tr("guideIntro")}
          </p>
        </div>

        {/* Overview */}
        <Section id="overview" title={tr("overview")}>
          <p className="mb-4 text-gray-700">
            {tr.rich("aiOverview", { strong: (chunks) => <strong>{chunks}</strong> })}
          </p>
          <p className="text-gray-700">
            {tr.rich("dashboardAccess", { strong: (chunks) => <strong>{chunks}</strong> })}
          </p>
        </Section>

        {/* API Key Agent Endpoint */}
        <Section id="api-key-agent" title={tr("agentEndpoint")}>
          <p className="mb-4 text-gray-700">
            {tr.rich("agentKeyInstructions", {
              strong: (chunks) => <strong>{chunks}</strong>,
              code: (chunks) => <code>{chunks}</code>,
            })}
          </p>

          <CodeBlock>
            {`curl -X POST https://your-practice.openvpm.com/api/v1/agent \\
  -H "Authorization: Bearer ovpm_<key>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "instruction": "Summarize today's checked-in appointments and flag overdue vaccines.",
    "allow_writes": false
  }'`}
          </CodeBlock>
        </Section>

        {/* SOAP Note Integration */}
        <Section id="soap-notes" title={tr("soapIntegrationTitle")}>
          <p className="mb-4 text-gray-700">
            {tr.rich("soapIntegration", { strong: (chunks) => <strong>{chunks}</strong> })}
          </p>

          <h3 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wider text-gray-500">
            {tr("endpoint")}
          </h3>
          <CodeBlock>
            {`POST /api/v1/soap-notes

Authorization: Bearer ovpm_<key>
Content-Type: application/json`}
          </CodeBlock>

          <h3 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wider text-gray-500">
            {tr("inputSchema")}
          </h3>
          <CodeBlock>
            {`{
  "patient_id": "uuid",          // Required - the patient record
  "appointment_id": "uuid",      // Required - active in-exam appointment
  "author_id": "uuid",           // Optional if appointment has a doctor
  "subjective": "string",        // Patient history, owner complaints
  "objective": "string",         // Physical exam findings, vitals
  "assessment": "string",        // Diagnosis, differential list
  "plan": "string",              // Treatment plan, follow-up
  "source": "string"             // Required - e.g. "scribenote", "vetrec"
}`}
          </CodeBlock>
          <p className="mt-3 text-sm text-gray-500">
            {tr.rich("soapAccess", { strong: (chunks) => <strong>{chunks}</strong> })}
          </p>

          <h3 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wider text-gray-500">
            {tr("curlExample")}
          </h3>
          <CodeBlock>
            {`curl -X POST https://your-practice.openvpm.com/api/v1/soap-notes \\
  -H "Authorization: Bearer ovpm_<key>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "patient_id": "a1b2c3d4-...",
    "appointment_id": "b2c3d4e5-...",
    "subjective": "Owner reports decreased appetite x3 days...",
    "objective": "T: 101.5F, HR: 120, RR: 24. Mild dehydration...",
    "assessment": "Suspect early-stage renal disease...",
    "plan": "CBC/Chem panel, urinalysis. Recheck in 2 weeks.",
    "source": "scribenote"
  }'`}
          </CodeBlock>
        </Section>

        {/* Dashboard Query Helpers */}
        <Section id="dashboard-query-helpers" title={tr("dashboardQueryHelpers")}>
          <p className="mb-6 text-gray-700">
            {tr.rich("dashboardQueries", { strong: (chunks) => <strong>{chunks}</strong> })}
          </p>

          <QueryCard
            name={tr("overdueVaccinations")}
            endpoint={tr("sessionProcedure", { procedure: "ai.patientsOverdueVaccinations" })}
            description={tr("overdueVaccinationsDescription")}
            response={`[
  {
    "patientId": "uuid",
    "patientName": "Bella",
    "species": "canine",
    "clientName": "Jane Smith",
    "vaccineName": "Rabies",
    "nextDueDate": "2025-11-15",
    "daysOverdue": 42
  }
]`}
          />

          <QueryCard
            name={tr("patientsForFollowUp")}
            endpoint={tr("sessionProcedure", { procedure: "ai.patientsNeedingFollowUp" })}
            description={tr("followUpDescription")}
            response={`[
  {
    "appointmentId": "uuid",
    "patientId": "uuid",
    "patientName": "Max",
    "species": "feline",
    "clientName": "John Doe",
    "lastVisit": "2026-03-14T15:30:00Z"
  }
]`}
          />

          <QueryCard
            name={tr("dailySummary")}
            endpoint={tr("sessionProcedure", { procedure: "ai.dailySummary" })}
            description={tr("dailySummaryDescription")}
            response={`{
  "date": "2026-03-17",
  "appointments": {
    "total": 24,
    "byStatus": {
      "scheduled": 5,
      "checked_in": 3,
      "in_exam": 2,
      "checked_out": 12,
      "no_show": 1,
      "cancelled": 1
    }
  },
  "patientsSeen": 14,
  "soapNotesCreated": 11,
  "invoicesPaid": 8
}`}
          />
        </Section>

        {/* Webhook Events */}
        <Section id="webhooks" title={tr("webhookEvents")}>
          <p className="mb-4 text-gray-700">
            {tr("webhookIntro")}
          </p>

          <div className="mb-6 rounded-lg border border-gray-200 bg-white p-6">
            <h3 className="mb-4 text-sm font-semibold uppercase tracking-wider text-gray-500">
              {tr("availableEvents")}
            </h3>
            <div className="space-y-3">
              {WEBHOOK_EVENT_DEFINITIONS.map((definition) => (
                <EventRow
                  key={definition.event}
                  event={definition.event}
                  description={describeEvent(definition.event)}
                />
              ))}
            </div>
          </div>

          <CodeBlock>
            {`// Webhook payload format
{
  "event": "appointment.created",
  "timestamp": "2026-03-17T09:15:00Z",
  "data": {
    "appointmentId": "uuid",
    "patientId": "uuid",
    "patientName": "Bella",
    "clientId": "uuid",
    "source": "dashboard"
  }
}`}
          </CodeBlock>

          <p className="mt-4 text-sm text-gray-500">
            Admins can create webhook subscriptions in Settings or through the
            <code>webhooks.create</code> API. The signing secret is returned once
            at creation time. Use a public HTTPS destination that accepts the
            POST directly. OpenVPM does not follow redirects.
          </p>
        </Section>

        {/* Footer */}
        <div className="mt-16 border-t border-gray-200 pt-8 text-center text-sm text-gray-500">
          <p>
            {tr("guideFooter")}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Reusable components                                                 */
/* ------------------------------------------------------------------ */

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="mb-12">
      <h2 className="mb-4 text-2xl font-bold text-gray-900">{title}</h2>
      {children}
    </section>
  );
}

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-gray-200 bg-gray-900 p-4 text-sm leading-relaxed text-gray-100">
      <code>{children}</code>
    </pre>
  );
}

function QueryCard({
  name,
  endpoint,
  description,
  response,
}: {
  name: string;
  endpoint: string;
  description: string;
  response: string;
}) {
  const tr = useTranslations("appApiDocsAi");
  return (
    <div className="mb-6 rounded-lg border border-gray-200 bg-white p-6">
      <h3 className="mb-1 text-lg font-semibold text-gray-900">{name}</h3>
      <code className="mb-3 block text-sm text-teal-600">{endpoint}</code>
      <p className="mb-4 text-sm text-gray-600">{description}</p>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-400">
        {tr("response")}
      </p>
      <CodeBlock>{response}</CodeBlock>
    </div>
  );
}

function EventRow({
  event,
  description,
}: {
  event: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-4">
      <code className="max-w-full rounded bg-teal-50 sm:shrink-0 px-2 py-1 text-sm font-medium text-teal-700">
        {event}
      </code>
      <span className="text-sm text-gray-600">{description}</span>
    </div>
  );
}
