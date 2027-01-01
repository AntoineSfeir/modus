/** Answer a question by looking up only the facts its proof is missing. */

import type { Store } from "../db.js";
import { Chainer } from "../reason/chainer.js";
import type { Answer, Atom } from "../types.js";
import { needs } from "./needs.js";
import { WIKIDATA_CONFIDENCE, type Lookup } from "./wikidata.js";

const MAX_LOOKUPS = 12;

export interface Learned {
  answers: Answer[];
  steps: { need: Atom; result: Lookup }[];
  /** Stopped with facts still worth looking up. */
  unfinished: boolean;
}

/**
 * @param properties relation → Wikidata property
 * @param lookUp     how to look one up; separate so it can be tested offline
 */
export async function learn(
  store: Store,
  goal: Atom,
  properties: Map<string, string>,
  lookUp: (name: string, property: string) => Promise<Lookup>,
): Promise<Learned> {
  const steps: Learned["steps"] = [];
  const tried = new Set<string>();
  const key = (a: Atom) => `${a.subject}|${a.relation}`;
  for (;;) {
    const answers = new Chainer(store).query(goal);
    if (answers.length > 0) return { answers, steps, unfinished: false };
    // Each fact learned can change what's needed next, so go one at a time.
    const need = needs(store, goal, (r) => properties.has(r)).find((n) => !tried.has(key(n)));
    if (!need) return { answers, steps, unfinished: false };
    if (steps.length >= MAX_LOOKUPS) return { answers, steps, unfinished: true };
    tried.add(key(need));
    const result = await lookUp(need.subject, properties.get(need.relation)!);
    steps.push({ need, result });
    if (result.kind !== "found") continue;
    for (const f of result.facts) {
      store.insertFact({
        subject: need.subject,
        relation: need.relation,
        object: f.object,
        sourceDoc: f.source,
        evidenceQuote: f.quote,
        spanStart: null,
        spanEnd: null,
        confidence: WIKIDATA_CONFIDENCE,
        extractor: "wikidata",
        validFrom: f.interval.from,
        validTo: f.interval.to,
      });
    }
  }
}
