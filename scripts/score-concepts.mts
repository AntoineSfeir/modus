/** Learn each concept from its training half and score it on the other half.
 *   MODUS_DB=clinic.db npx tsx scripts/score-concepts.mts concepts.json */
import { readFileSync } from "node:fs";
import { Store } from "../src/db.js";
import { describe, learnConcept } from "../src/evolve/concept.js";
import { Chainer } from "../src/reason/chainer.js";

type Example = { name: string; positive: boolean };
const concepts = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as { hidden_rule: string; ignore: string[]; train: Example[]; test: Example[] }[];
const store = new Store(process.env.MODUS_DB ?? "modus.db");
let [right, guess, total] = [0, 0, 0];
for (const [n, c] of concepts.entries()) {
  const started = Date.now();
  const rules = learnConcept(store, { relation: "concept", object: "yes" }, c.train, c.ignore);
  // Classified by the real reasoner, not by the learner's own bookkeeping.
  const chainer = new Chainer(store, [...store.activeRules(), ...rules.map((r, i) => ({ ...r, id: -1 - i, origin: "mined", status: "active" as const, createdAt: "" }))]);
  const says = (e: Example) => chainer.query({ subject: e.name, relation: "concept", object: "yes" }).length > 0;
  const tally = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const e of c.test) tally[says(e) ? (e.positive ? "tp" : "fp") : e.positive ? "fn" : "tn"]++;
  const ok = tally.tp + tally.tn;
  const majority = Math.max(c.test.filter((e) => e.positive).length, c.test.filter((e) => !e.positive).length);
  if (!c.hidden_rule.startsWith("REAL")) { right += ok; guess += majority; total += c.test.length; }
  console.log(`\n${n + 1}. hidden: ${c.hidden_rule}`);
  for (const r of rules) console.log(`   learned: ${describe(r)}  [${r.confidence}; ${r.right} right, ${r.wrong} wrong]`);
  console.log(`   unseen rooms: ${ok}/${c.test.length} right (always guessing the commoner answer: ${majority})  ${JSON.stringify(tally)}  ${Date.now() - started} ms`);
}
console.log(`\nHidden rules overall: ${right}/${total} (${((100 * right) / total).toFixed(1)}%), guessing ${((100 * guess) / total).toFixed(1)}%`);
