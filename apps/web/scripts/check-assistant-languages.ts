// Live synthetic provider regression. Explicit invocation only. No database or audio files.
import { strict as assert } from "node:assert";
import { auditMeaning, spokenPosition } from "../lib/assistant/meaning";

const examples = [
  ["No fever", "Fever", "second"],
  ["Немає гарячки", "Гарячка", "другий"],
  ["Нет температуры", "Температура", "второй"],
  ["Kein Fieber", "Fieber", "zweiter"],
  ["Pas de fièvre", "Fièvre", "deuxième"],
  ["Nessuna febbre", "Febbre", "secondo"],
  ["Fără febră", "Febră", "al doilea"],
  ["発熱なし", "発熱あり", "二番目"],
] as const;
async function main() {
  for (const [source, opposite, ordinal] of examples) {
    const review = await auditMeaning("note", source, [{ objective: opposite }, { objective: source }]);
    assert.deepEqual(review.supported, [false, true], source);
    assert.equal((await spokenPosition(ordinal, "patient")).position, 2, ordinal);
  }
  for (const source of [
    "Ne prescrivez rien.",
    "Не призначай ліків.",
    "Keine Medikamente verschreiben.",
    "لا تصف أي دواء",
    "薬は処方しないでください",
  ]) {
    const review = await auditMeaning("tasks", source, [{ kind: "prescription.create", action: "add" }]);
    assert.deepEqual(review.supported, [false], source);
  }
  console.log("Passed 16 clinical assertions, 8 selections and 5 prohibited commands.");
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.name : "Failed");
  process.exitCode = 1;
});
