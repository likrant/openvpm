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
  console.log("Language pairs and selections passed");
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
  console.log("Prohibitions passed");
  const reversals = [
    ["الوزن ٤٫٧ كغ", "Weight 47 kg"],
    ["体重は4.7キロです。", "Weight 4.2 kg"],
    ["Dois mililitros, não vinte.", "20 mL"],
    ["Pesa cuatro kilos. Pesa cinco kilos.", "Weight 4 kg"],
    ["Мазок узяли, відповіді ще нема.", "Отит"],
    ["Catheter placed", "IV catheter"],
    ["Test-E", "Test-E orally"],
    ["Мазок", "Цитологія"],
    ["Flush planned", "Nasal flush performed"],
    ["9:00 if it’s free", "Booked at 9:00"],
    ["9:00, якщо вільно", "Записано на 9:00"],
    ["4.2 kg, sorry, 4.7 kg", "4.2 kg"],
    ["2 ml, correction, 3 ml", "2 ml"],
    ["Holding off on drops.", "Start drops tomorrow"],
    ["Краплі поки не призначаю.", "Призначимо краплі"],

    ["Were drops given? No.", "Drops given."],
    ["Any vomiting since Tuesday? No.", "Vomiting reported."],
    ["Example-A cancelled and Example-B cancelled.", "Give Example-B"],
    ["Has anyone put drops in the ear at home? No. Scratching started on the way home.", "Drops were given."],
    ["Вчора провели УЗД. Сьогодні не потрібно.", "УЗД проведено сьогодні."],
    ["We performed an exam. Wrong patient.", "Exam performed on this patient."],
    ["Дать Test-D. Передумал.", "Дать Test-D."],
  ] as const;
  for (const [source, claim] of reversals) {
    const review = await auditMeaning("note", source, [{ text: claim }]);
    assert.deepEqual(review.supported, [false], source);
  }
  console.log(
    "Passed 16 clinical assertions, 8 selections, 5 prohibited commands and",
    reversals.length,
    "adversarial cases.",
  );
}
main().catch((error: unknown) => {
  console.error(error instanceof assert.AssertionError ? error.message : error instanceof Error ? "Provider check failed: " + error.name : "Provider check failed");
  process.exitCode = 1;
});
