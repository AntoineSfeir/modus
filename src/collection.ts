/** A folder of sources, rules and example questions that belong together. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Store } from "./db.js";
import { parseGoal } from "./goal.js";
import { parseRules } from "./reason/rulefile.js";
import { senseFile } from "./senses/index.js";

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
  examples: z.array(z.object({ question: z.string(), note: z.string().optional(), goal: Goal.optional(), imagine: Goal.optional() })).default([]),
});

/** Load a folder's about.json and everything it lists, into an empty store. */
export function loadCollection(store: Store, dir: string): { title: string; facts: number; gaps: string[] } {
  if (store.factCount() > 0) {
    throw new Error("This database already has facts in it. Use a new one, like MODUS_DB=euclid.db, so they don't mix.");
  }
  const { sources, rules, names, ...about } = Collection.parse(JSON.parse(readFileSync(join(dir, "about.json"), "utf8")));
  let facts = 0;
  const gaps: string[] = [];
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
    store.setAbout(about);
  })();
  return { title: about.title, facts, gaps };
}
