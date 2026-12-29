import assert from "node:assert/strict";
import { test } from "bun:test";
import { parseReport, sourcesIn, splitAnswer } from "../desktop/ui/report.ts";

test("reports split into sections, whether headings are plain, bold or marked", () => {
  const body = "Uma frase, com pontuação.\n\nOutra frase.";
  for (const mark of [(h: string) => h, (h: string) => `**${h}**`, (h: string) => `## ${h}:`]) {
    assert.deepEqual(parseReport(`${mark("Conclusão")}\n\n${body}\n\n${mark("O que mudou")}\nNada.`), [
      { heading: "Conclusão", body }, { heading: "O que mudou", body: "Nada." },
    ]);
  }
  assert.deepEqual(parseReport("Just one paragraph, no headings."), [{ heading: undefined, body: "Just one paragraph, no headings." }].map(({ body }) => ({ body })));
  assert.deepEqual(parseReport(""), []);
});

test("the headline is short, and the rest of the answer follows it", () => {
  assert.deepEqual(splitAnswer("Use tabs. Spaces only in YAML (https://yaml.org/spec)."), { headline: "Use tabs.", detail: "Spaces only in YAML." });
  const long = splitAnswer("Pavlidis é o MVP provisório, não oficial, pelo rendimento acumulado: 18 golos e uma clara vantagem em participações diretas sobre o principal rival. Segue 1.º lugar. https://a.pt/x");
  assert.equal(long.headline, "Pavlidis é o MVP provisório, não oficial, pelo rendimento acumulado.");
  assert.match(long.detail, /^18 golos e uma clara.*rival\. Segue 1\.º lugar\.$/);
  assert.deepEqual(splitAnswer(""), { headline: "", detail: "" });
});

test("sources are listed once, without trailing punctuation", () => {
  assert.deepEqual(sourcesIn("See (https://a.pt/x), then https://b.pt.", undefined, "https://a.pt/x"), ["https://a.pt/x", "https://b.pt"]);
});
