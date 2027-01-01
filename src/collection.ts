/** A folder of sources, rules and example questions that belong together. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Store } from "./db.js";
import { parseGoal } from "./goal.js";
import { readProofs, sayFact } from "./proof/language.js";
import { checkAll } from "./proof/prove.js";
import { figureOf, inWords } from "./proof/show.js";
import { parseRules } from "./reason/rulefile.js";
import { senseFile } from "./senses/index.js";
import type { CheckedProof } from "./types.js";

const Goal = z.string().refine((g) => {
  try {
    return Boolean(parseGoal(g));
  } catch {
    return false;
  }
}, "should be three terms");

const Collection = z.object({
  title: z.string(),
  intro: z.string(),
  layout: z.literal("layers").optional(),
  sources: z.array(z.string()),
  rules: z.array(z.string()).default([]),
  /** Familiar name → the name the sources use. */
  names: z.record(z.string(), z.string()).default({}),
  examples: z.array(z.object({ question: z.string(), note: z.string().optional(), goal: Goal.optional(), imagine: Goal.optional(), look: z.string().optional() })).default([]),
  /** Proofs to check, and how their names start here and in the sources. */
  proofs: z.object({ file: z.string(), names: z.tuple([z.string(), z.string()]), notes: z.record(z.string(), z.string()).default({}), words: z.record(z.string(), z.string()).default({}) }).optional(),
});

/** Checks proofs, and sorts them by the thing each is about. Any that fail are gaps. */
function checkProofs(text: string, [here, there]: [string, string], notes: Record<string, string>, words: Record<string, string>) {
  const entries = readProofs(text);
  const library = new Map(entries.map((e) => [e.name, e]));
  const entityOf = (name: string) => {
    const number = name.startsWith(here) ? /^\d+/.exec(name.slice(here.length)) : null;
    return number ? there + number[0] : null;
  };
  const about: Record<string, CheckedProof[]> = {};
  const gaps: string[] = [];
  checkAll(entries).forEach((c, i) => {
    const entity = entityOf(c.name);
    if (!c.ok) gaps.push(`${c.name}: ${c.problem}`);
    if (!c.ok || !entity) return;
    (about[entity] ??= []).push({
      name: c.name,
      kind: c.kind,
      says: c.says,
      ...(notes[c.name] ? { note: notes[c.name] } : {}),
      given: entries[i]!.given.map(sayFact),
      show: entries[i]!.show.map(sayFact),
      drawnBy: entries[i]!.by ?? "a person",
      drawing: inWords(entries[i]!.steps, library, words),
      figure: figureOf(entries[i]!, library),
      uses: c.uses.map((name) => {
        const used = entries.find((e) => e.name === name);
        return { name, kind: used?.kind ?? "axiom", says: used?.says ?? "", entity: entityOf(name) };
      }),
      reasons: c.reasons.map((r) => ({ says: r.says, because: r.on ? `${r.because} (${r.on.join(" ")})` : r.because, from: r.from })),
    });
  });
  return { about, gaps };
}

/** Load a folder's about.json and everything it lists, into an empty store. */
export function loadCollection(store: Store, dir: string): { title: string; facts: number; gaps: string[] } {
  if (store.factCount() > 0) {
    throw new Error("This database already has facts in it. Use a new one, like MODUS_DB=euclid.db, so they don't mix.");
  }
  const { sources, rules, names, proofs, ...about } = Collection.parse(JSON.parse(readFileSync(join(dir, "about.json"), "utf8")));
  let facts = 0;
  const gaps: string[] = [];
  const checked = proofs && checkProofs(readFileSync(join(dir, proofs.file), "utf8"), proofs.names, proofs.notes, proofs.words);
  gaps.push(...(checked?.gaps ?? []));
  store.db.transaction(() => {
    for (const path of sources) {
      const read = senseFile(store, join(dir, path));
      facts += read.stored;
      gaps.push(...read.gaps);
    }
    for (const path of rules) {
      const parsed = parseRules(readFileSync(join(dir, path), "utf8"));
      for (const r of parsed.rules) store.insertRule({ ...r, origin: "hand", status: "active" });
      for (const r of parsed.complete) store.setComplete(r);
    }
    for (const [alias, name] of Object.entries(names)) store.addAlias(alias, name);
    store.setAbout({ ...about, ...(checked ? { proofs: checked.about } : {}) });
  })();
  return { title: about.title, facts, gaps };
}
