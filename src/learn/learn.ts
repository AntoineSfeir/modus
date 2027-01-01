/** Answer a question by looking up only the facts its proof is missing. */

import type { Store } from "../db.js";
import { Chainer } from "../reason/chainer.js";
import type { Answer, Atom } from "../types.js";
import { needs } from "./needs.js";
import type { Lookup } from "./wikidata.js";

const MAX_LOOKUPS = 12;

export interface Learned {
  answers: Answer[];
  steps: { need: Atom; result: Lookup }[];
  /** Stopped with facts still worth looking up. */
  unfinished: boolean;
}

export interface Watch {
  onStart?: (need: Atom) => void;
  onStep?: (step: Learned["steps"][number]) => void;
  /** Stops before the next lookup. */
  signal?: AbortSignal;
}

/**
 * @param canLookUp whether a relation can be looked up at all
 * @param lookUp    how to look one up; separate so it can be tested offline
 */
export async function learn(
  store: Store,
  goal: Atom,
  canLookUp: (relation: string) => boolean,
  lookUp: (name: string, relation: string) => Promise<Lookup>,
  { onStart, onStep, signal }: Watch = {},
): Promise<Learned> {
  const steps: Learned["steps"] = [];
  const tried = new Set<string>();
  const key = (a: Atom) => `${a.subject}|${a.relation}`;
  for (;;) {
    const answers = new Chainer(store).query(goal);
    if (answers.length > 0) return { answers, steps, unfinished: false };
    // Each fact learned can change what's needed next, so go one at a time.
    const need = needs(store, goal, canLookUp).find((n) => !tried.has(key(n)));
    if (!need) return { answers, steps, unfinished: false };
    if (steps.length >= MAX_LOOKUPS || signal?.aborted) return { answers, steps, unfinished: true };
    tried.add(key(need));
    onStart?.(need);
    let result = await lookUp(need.subject, need.relation);
    if (result.kind === "found") {
      // A source the user has stopped trusting doesn't come back this way.
      const undone = new Set(store.retractions().map((r) => r.sourceDoc));
      const facts = result.facts.filter((f) => !undone.has(f.source));
      result = facts.length > 0 ? { ...result, facts } : { kind: "nothing", why: "only a source you've stopped using says so" };
    }
    steps.push({ need, result });
    for (const f of result.kind === "found" ? result.facts : []) {
      store.insertFact({
        subject: need.subject,
        relation: need.relation,
        object: f.object,
        sourceDoc: f.source,
        evidenceQuote: f.quote,
        spanStart: null,
        spanEnd: null,
        confidence: f.confidence,
        extractor: f.extractor,
        validFrom: f.interval.from,
        validTo: f.interval.to,
      });
    }
    onStep?.({ need, result });
  }
}
