/**
 * Preview or translate unchanged, fictional portal messages from the demo seed.
 * Run from packages/db with DATABASE_URL set:
 * pnpm exec tsx localize-demo-portal-messages.ts --practice-id UUID --language uk
 * Add --apply to write the changes. No other messages are modified.
 */
import { config } from "dotenv";
import { and, eq } from "drizzle-orm";
import { getSeedPortalMessages } from "./seed-portal-messages";
import { communications, practices } from "./schema";

config({ path: "../../.env" });

async function main() {
  const args = process.argv.slice(2);
  const option = (name: string) => {
    const index = args.indexOf(name);
    return index < 0 ? undefined : args[index + 1];
  };
  const practiceId = option("--practice-id");
  const language = option("--language");
  if (!practiceId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(practiceId) || !language) {
    throw new Error("Provide --practice-id UUID and --language en|uk|ro|es-419|it");
  }
  const original = getSeedPortalMessages("en");
  const translated = getSeedPortalMessages(language);
  const { db } = await import("./client");
  const [practice] = await db.select({ name: practices.name, email: practices.email })
    .from(practices).where(eq(practices.id, practiceId));
  if (practice?.name !== "Neighborhood Veterinary" || practice.email !== "hello@neighborhoodvet.example.com") {
    throw new Error("The specified practice does not match the demo seed.");
  }
  const apply = args.includes("--apply");
  let matched = 0;
  let changed = 0;
  for (const [index, fixture] of original.entries()) {
    const next = translated[index]!;
    const matches = and(
      eq(communications.practiceId, practiceId),
      eq(communications.channel, "portal"),
      eq(communications.direction, "inbound"),
      eq(communications.subject, fixture.subject),
      eq(communications.content, fixture.content),
    );
    const rows = await db.select({ id: communications.id }).from(communications).where(matches);
    matched += rows.length;
    if (apply && (fixture.subject !== next.subject || fixture.content !== next.content)) {
      const updated = await db.update(communications)
        .set({ subject: next.subject, content: next.content })
        .where(matches).returning({ id: communications.id });
      changed += updated.length;
    }
  }
  console.log(`Matched ${matched} unchanged demo messages. ${apply ? `Updated ${changed}.` : "Preview only; add --apply to update."}`);
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error instanceof Error ? error.message : "Demo message localization failed");
  process.exit(1);
});
