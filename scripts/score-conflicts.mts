/**
 * Score lists of conflicting item pairs for corpus/conflicts.
 *   MODUS_DB=conflicts.db npx tsx scripts/score-conflicts.mts [list.json ...]
 * modus's own list is taken from its contradiction sweep, before any retraction.
 */
import { readFileSync } from "node:fs";
import { Store } from "../src/db.js";
import { sweep } from "../src/reason/consistency.js";

const root = new URL("../corpus/conflicts/", import.meta.url);
type Pairs = [number, number][];
const norm = (ps: Pairs) => new Set(ps.map((p) => [...p].sort((a, b) => a - b).join("+")));
const key = norm(JSON.parse(readFileSync(new URL("key.json", root), "utf8")).conflicts);

function score(name: string, pairs: Pairs) {
  const got = norm(pairs);
  const missed = [...key].filter((p) => !got.has(p));
  const extra = [...got].filter((p) => !key.has(p));
  console.log(
    `${name.padEnd(28)} found ${key.size - missed.length}/${key.size} · false alarms ${extra.length} · errors ${missed.length + extra.length}`,
  );
  if (missed.length) console.log(`    missed: ${missed.join(", ")}`);
  if (extra.length) console.log(`    false alarms: ${extra.join(", ")}`);
}

const store = new Store(process.env.MODUS_DB ?? "modus.db");
const { contradictions, incomplete } = sweep(store);
if (incomplete.length) console.log("Warning: the sweep hit its limit.");
const item = (docs: string[]) => {
  const n = /item-(\d+)\.md$/.exec(docs[0] ?? "");
  if (docs.length !== 1 || !n) throw new Error(`Expected one item, got: ${docs.join(", ")}`);
  return Number(n[1]);
};
score("modus", contradictions.flatMap((c) => c.sources.map(([a, b]): [number, number] => [item(a), item(b)])));
for (const file of process.argv.slice(2)) {
  const list = JSON.parse(readFileSync(file, "utf8")) as { name: string; conflicts: Pairs };
  score(list.name, list.conflicts);
}
