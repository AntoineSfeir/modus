/** Save the exact page versions the reading test uses, and show where each answer is.
 *  No language model. First run pins each page's revision in pages.json. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { excerpt, LiveWorld } from "../src/learn/web.js";

const dir = "corpus/reading";
const questions = JSON.parse(readFileSync(`${dir}/questions.json`, "utf8")) as { page: string; name: string; relation: string; answers: string[] }[];
const pinned = `${dir}/pages.json`;
if (!existsSync(pinned)) {
  const titles = [...new Set(questions.map((q) => q.page))];
  const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", prop: "revisions", rvprop: "ids", titles: titles.join("|") });
  const res = await fetch(`https://en.wikipedia.org/w/api.php?${params}`, { headers: { "user-agent": "modus/0.1 (knowledge base research tool)" } });
  const data = (await res.json()) as { query: { pages: { title: string; revisions: { revid: number }[] }[] } };
  writeFileSync(pinned, `${JSON.stringify(Object.fromEntries(data.query.pages.map((p) => [p.title, p.revisions[0]!.revid])), null, 2)}\n`);
}
const revisions = JSON.parse(readFileSync(pinned, "utf8")) as Record<string, number>;
const saved = "data/reading/pages.json";
const pages: Record<string, string> = existsSync(saved) ? JSON.parse(readFileSync(saved, "utf8")) : {};
const world = new LiveWorld();
for (const [title, id] of Object.entries(revisions)) pages[title] ??= (await world.fetch(`https://en.wikipedia.org/w/index.php?oldid=${id}`)).text;
writeFileSync(saved, JSON.stringify(pages));
for (const q of questions) {
  const text = pages[q.page]!;
  const part = excerpt(text, q.name, q.relation);
  const has = (t: string) => q.answers.some((a) => t.toLowerCase().includes(a.toLowerCase()));
  console.log(`${q.name} ${q.relation}: page ${text.length}, shown ${part.length}; answer on page ${has(text)}, in the part shown ${has(part)}`);
}
