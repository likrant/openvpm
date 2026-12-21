import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AIIntegrationDocs from "@/app/api-docs/ai/page";
import { WEBHOOK_EVENT_DEFINITIONS } from "@/lib/webhook-events";
import { lookupMessage } from "@/i18n/merge";
import { messagesFor } from "@/i18n/catalog";
import { SUPPORTED_LANGUAGES, type Language } from "@/i18n/config";

function renderDocs(locale: Language) {
  return renderToStaticMarkup(createElement(NextIntlClientProvider, {
    locale, messages: messagesFor(locale), timeZone: "UTC",
    children: createElement(AIIntegrationDocs),
  }));
}

describe("AI integration docs", () => {
  beforeEach(() => { vi.stubGlobal("React", React); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each(SUPPORTED_LANGUAGES)("renders the complete agent instructions in %s", (locale) => {
    const html = renderDocs(locale);
    const paragraph = html.match(/<p\b[^>]*>[\s\S]*?<\/p>/g)?.find(p => p.includes("allow_writes: false"));
    expect(paragraph).toBeDefined();
    for (const scope of ["agent:run", "agent:write", "appointments:write", "records:write"]) {
      expect(paragraph).toContain("<strong>" + scope + "</strong>");
    }
    for (const value of ["false", "true"]) {
      expect(paragraph).toContain("<code>allow_writes: " + value + "</code>");
    }
    expect(paragraph).not.toMatch(/[\p{L}](?:<strong>|<code>)|<\/(?:strong|code)>\p{L}/u);
    expect(html).not.toContain("appApiDocsAi.");
    const messages = messagesFor(locale);
    for (const { event, description } of WEBHOOK_EVENT_DEFINITIONS) {
      const label = lookupMessage(messages, "webhookDescriptions." + event);
      if (locale === "en") expect(label).toBe(description);
      else expect(label).not.toBe(description);
      expect(html).toContain(event);
      expect(html).toContain(label);
    }
  });

  it("documents live API key and webhook integration paths", () => {
    const source = renderDocs("en");

    expect(source).toContain("POST https://your-practice.openvpm.com/api/v1/agent");
    expect(source).toContain("POST /api/v1/soap-notes");
    expect(source).toContain("records:write");
    expect(source).toContain("agent:run");
    expect(source).toContain("agent:write");
    expect(source).toContain("webhooks.create");
    expect(source).toContain("Dashboard Query Helpers");
    expect(source).toContain("not API-key REST endpoints");
    expect(source).toContain(
      "tRPC: ai.patientsOverdueVaccinations (session cookie)"
    );
    expect(source).not.toContain("/api/trpc/ai.createSoapFromAI");
    expect(source).not.toContain("GET /api/trpc/ai.");
    expect(source).not.toContain("next-auth.session-token");
    expect(source).not.toContain("Webhook registration endpoint coming soon");
    expect(source).not.toContain("API Key Authentication");
    expect(source).not.toContain("Coming Soon");
    expect(source).not.toContain("Voice Agent Integration");
  });
});
