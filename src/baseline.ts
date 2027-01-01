/**
 * Baselines: the same questions put straight to a language model, either from
 * memory ("closed") or with every source document in front of it ("open").
 * If modus can't beat, or at least complement, "paste the documents in and
 * ask", its machinery isn't paying for itself.
 */

import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { Store } from "./db.js";
import { grade, type Grade } from "./evolve/grade.js";
import { Chainer } from "./reason/chainer.js";
import type { Bindings, EvalQuestion } from "./types.js";

const MODEL = process.env.MODUS_MODEL ?? "claude-opus-5-5";

const AnswersSchema = z.object({
  answers: z.array(
    z.object({
      id: z.number().int().describe("The question's number"),
      answers: z.array(z.string()).describe("Every answer, names only; empty if you don't know"),
    }),
  ),
});

const AnswerFileSchema = AnswersSchema.extend({ name: z.string() });
export type AnswerFile = z.infer<typeof AnswerFileSchema>;

export const INSTRUCTIONS = {
  closed:
    "Answer each question from what you already know. List every correct answer, as names only. If you don't know, give an empty list rather than guessing.",
  open: "Answer each question using only the documents provided. Answers may need facts from several documents. List every answer the documents support, as names only. If they don't support one, give an empty list rather than guessing.",
};

/** Questions are numbered by position within their split, so ids are stable. */
export function questionList(questions: EvalQuestion[]): string {
  return questions
    .map((q, i) => {
      if (!q.question) throw new Error(`Question ${i + 1} has no plain-English wording.`);
      return `${i + 1}. ${q.question}`;
    })
    .join("\n");
}

export async function runBaseline(
  mode: "closed" | "open",
  questions: EvalQuestion[],
  docs: { path: string; text: string }[],
): Promise<AnswerFile> {
  const client = new Anthropic();
  const documents = docs
    .map((d) => `<document path="${d.path}">\n${d.text}\n</document>`)
    .join("\n\n");
  const response = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    system: INSTRUCTIONS[mode],
    messages: [
      {
        role: "user",
        content: `${mode === "open" ? `${documents}\n\n` : ""}Questions:\n${questionList(questions)}`,
      },
    ],
    output_config: { effort: "high", format: zodOutputFormat(AnswersSchema) },
  });
  if (response.stop_reason !== "end_turn" || !response.parsed_output) {
    throw new Error(`Baseline gave no usable answer (stop reason: ${response.stop_reason})`);
  }
  return { name: `${MODEL}, ${mode}-book`, answers: response.parsed_output.answers };
}

function scoreLine(name: string, grades: Grade[]): string {
  const found = grades.reduce((n, g) => n + g.found, 0);
  const expected = grades.reduce((n, g) => n + g.expected, 0);
  const spurious = grades.reduce((n, g) => n + g.spurious, 0);
  const perfect = grades.filter((g) => g.found === g.expected && g.spurious === 0).length;
  const pct = (a: number, b: number) => (b === 0 ? "  –" : `${Math.round((100 * a) / b)}%`);
  return [
    name.padEnd(34),
    `recall ${found}/${expected} (${pct(found, expected)})`.padEnd(24),
    `precision ${pct(found, found + spurious)}`.padEnd(17),
    `${spurious} unconfirmed`.padEnd(17),
    `fully right ${perfect}/${grades.length}`,
  ].join("");
}

/** Score modus and any baseline answer files on the same questions. */
export function compare(store: Store, questions: EvalQuestion[], files: string[]): string {
  const lines: string[] = [];
  const chainer = new Chainer(store);
  lines.push(
    scoreLine(
      "modus",
      questions.map((q) =>
        grade(q, chainer.query(q.goal, { at: q.at }).map((a) => a.bindings), (n) => store.resolveEntity(n)),
      ),
    ),
  );
  for (const file of files) {
    const parsed = AnswerFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    const byId = new Map(parsed.answers.map((a) => [a.id, a.answers]));
    const grades = questions.map((q, i) => {
      const variable = [q.goal.subject, q.goal.object].find((t) => t.startsWith("?")) ?? "?a";
      const answers: Bindings[] = (byId.get(i + 1) ?? []).map((a) => ({ [variable]: a }));
      return grade(q, answers);
    });
    lines.push(scoreLine(parsed.name, grades));
  }
  return lines.join("\n");
}
