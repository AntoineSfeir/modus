/**
 * Compare models at reading one fact from one page, through the same checks
 * `learn` uses. Spends real money: stops before it could pass the limit.
 *   npx tsx scripts/score-reading.mts <limit in dollars> <out.json>
 */
import "../src/env.js";
import { readFileSync, writeFileSync } from "node:fs";
import { grade } from "../src/evolve/grade.js";
import { excerpt, LiveWorld, Web } from "../src/learn/web.js";

/** Dollars per million tokens, in and out. */
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-6": [2, 10], "claude-opus-5-6": [4, 20], "claude-opus-5-5": [4, 20],
};
// Cheapest first, so that the limit cuts the dearest short.
const RUNS: [model: string, whole: boolean, repeats: number][] = [
  ["claude-haiku-5-5", false, 3], ["claude-haiku-5-5", true, 1], ["claude-sonnet-5-6", false, 2],
  ["claude-opus-5-6", false, 1], ["claude-opus-5-5", false, 1], ["claude-opus-5-5", true, 1],
];
const limit = Number(process.argv[2]);
if (!(limit > 0) || !process.argv[3]) throw new Error("usage: score-reading.mts <limit in dollars> <out.json>");
const questions = JSON.parse(readFileSync("corpus/reading/questions.json", "utf8")) as { page: string; name: string; relation: string; answers: string[] }[];
const pages = JSON.parse(readFileSync("data/reading/pages.json", "utf8")) as Record<string, string>;

/** Money spent, plus the most that calls in progress could cost. */
let committed = 0;
const results: Record<string, unknown>[] = [];
const jobs = RUNS.flatMap(([model, whole, repeats]) => Array.from({ length: repeats }, (_, n) => questions.map((q) => ({ model, whole, n, q }))).flat());
const worker = async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { model, whole, n, q } = job;
    const [inPrice, outPrice] = PRICES[model]!;
    const text = pages[q.page]!;
    const shown = whole ? Math.min(text.length, 60_000) : excerpt(text, q.name, q.relation).length;
    const most = ((shown / 2 + 2000) * inPrice + 4000 * outPrice) / 1e6;
    const base = { run: `${model} ${whole ? "whole page" : "parts"}`, n, question: `${q.name} ${q.relation}` };
    if (committed + most > limit) { results.push({ ...base, skipped: true }); continue; }
    committed += most;
    const live = new LiveWorld(model, whole);
    const web = new Web({ reader: model, find: live.find.bind(live), pageOf: live.pageOf.bind(live), read: live.read.bind(live), fetch: async (url) => ({ url, text }) }, [`https://en.wikipedia.org/wiki/${q.page}`]);
    const started = Date.now();
    try {
      const r = await web.lookUp(q.name, q.relation);
      const cost = (live.usage.input * inPrice + live.usage.output * outPrice) / 1e6;
      committed += cost - most;
      const got = r.kind === "found" ? r.facts.map((f) => f.object) : [];
      const expected = q.answers.slice(0, 1).map((x) => ({ x }));
      const g = grade({ id: 0, goal: { subject: q.name, relation: q.relation, object: "?x" }, expected, acceptable: q.answers, aliases: Object.fromEntries(q.answers.map((a) => [a, q.answers[0]!])) } as unknown as Parameters<typeof grade>[0], got.map((x) => ({ x })));
      const verdict = g.spurious > 0 ? "wrong" : q.answers.length === 0 ? "right" : g.found > 0 ? "right" : "missed";
      results.push({ ...base, verdict, got, quotes: r.kind === "found" ? r.facts.map((f) => f.quote) : [], rejected: web.rejected, cost, ms: Date.now() - started });
    } catch (err) {
      // What it cost is unknown, so the most it could have stays counted.
      results.push({ ...base, verdict: "error", error: String(err).slice(0, 300), cost: most });
    }
  }
};
await Promise.all(Array.from({ length: 10 }, worker));
writeFileSync(process.argv[3]!, `${JSON.stringify(results, null, 1)}\n`);
for (const run of new Set(results.map((r) => r.run as string))) {
  const rs = results.filter((r) => r.run === run);
  const count = (v: string) => rs.filter((r) => r.verdict === v).length;
  const done = rs.filter((r) => !r.skipped);
  const cost = done.reduce((s, r) => s + (r.cost as number), 0);
  console.log(`${run}: ${count("right")}/${done.length} right, ${count("wrong")} wrong, ${count("missed")} missed, ${count("error")} errors, ${rs.length - done.length} skipped; ${(100 * cost / done.length).toFixed(3)} cents each`);
}
console.log("\nNot right:");
for (const r of results) if (r.verdict && r.verdict !== "right") console.log(JSON.stringify({ ...r, cost: undefined, ms: undefined }).slice(0, 420));
console.log(`\nSpent at most $${committed.toFixed(3)}`);
