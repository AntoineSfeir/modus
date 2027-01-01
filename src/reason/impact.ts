/**
 * What a change does to everything that can be concluded: what falls, what
 * weakens, what becomes true. Nothing is stored about conclusions, so there is
 * nothing to go stale; the next query simply works from the new facts.
 *
 * The change can be real (a source is retracted) or imagined (a door is
 * blocked). Those differ: a retracted source leaves a gap in what is known,
 * while an imagined change alters the world and leaves knowledge of it whole.
 */

import { Chainer } from "./chainer.js";
import type { Store } from "../db.js";
import type { Atom } from "../types.js";

interface Conclusion {
  subject: string;
  relation: string;
  object: string;
  confidence: number;
}

export interface Impact {
  lost: Conclusion[];
  gained: Conclusion[];
  weakened: (Omit<Conclusion, "confidence"> & { before: number; after: number })[];
  /** A search hit its limit, so some effects may be missing. */
  incomplete: boolean;
}

function conclusions(store: Store, relations: Set<string>, subjects: Set<string>) {
  const out = new Map<string, Conclusion>();
  const chainer = new Chainer(store);
  let truncated = false;
  for (const relation of relations) {
    for (const subject of subjects) {
      for (const a of chainer.query({ subject, relation, object: "?o" })) {
        const object = a.bindings["?o"]!;
        out.set(`${subject}|${relation}|${object}`, { subject, relation, object, confidence: a.confidence });
      }
      truncated ||= chainer.truncated;
    }
  }
  return { out, truncated };
}

/** Run `change` and report how conclusions differ. `only` limits which relations are compared. */
export function impactOf(store: Store, change: () => void, only?: string[]): Impact {
  const scope = () => {
    const subjects = new Set<string>();
    const relations = new Set(only ?? store.activeRules().map((r) => r.head.relation));
    for (const f of store.allFacts()) {
      subjects.add(f.subject).add(f.object);
      if (!only) relations.add(f.relation);
    }
    return { subjects, relations };
  };
  const was = scope();
  const before = conclusions(store, was.relations, was.subjects);
  change();
  const is = scope();
  const after = conclusions(store, is.relations, is.subjects);

  const impact: Impact = { lost: [], gained: [], weakened: [], incomplete: before.truncated || after.truncated };
  for (const [key, c] of before.out) {
    const now = after.out.get(key);
    if (!now) impact.lost.push(c);
    else if (now.confidence < c.confidence - 1e-9) {
      const { subject, relation, object } = c;
      impact.weakened.push({ subject, relation, object, before: c.confidence, after: now.confidence });
    }
  }
  for (const [key, c] of after.out) if (!before.out.has(key)) impact.gained.push(c);
  return impact;
}

/** Imagine facts gone or added, and report what would change. The store is left as it was. */
export function whatIf(
  store: Store,
  { remove = [], add = [] }: { remove?: Atom[]; add?: Atom[] },
  only?: string[],
): Impact {
  store.db.exec("BEGIN");
  try {
    return impactOf(
      store,
      () => {
        for (const pattern of remove) {
          const facts = store.matchFacts(pattern);
          if (facts.length === 0) {
            throw new Error(`Nothing to remove: no fact matches "${pattern.subject} ${pattern.relation} ${pattern.object}"`);
          }
          for (const f of facts) store.db.prepare("DELETE FROM facts WHERE id = ?").run(f.id);
        }
        for (const a of add) {
          store.insertFact({
            ...a,
            sourceDoc: null,
            evidenceQuote: null,
            spanStart: null,
            spanEnd: null,
            confidence: 1,
            extractor: "imagined",
            validFrom: null,
            validTo: null,
          });
        }
      },
      only,
    );
  } finally {
    store.db.exec("ROLLBACK");
  }
}

/** Imagine a source undone, and report what would fall. The store is left as it was. */
export function whatIfRetracted(store: Store, source: string): Impact {
  store.db.exec("BEGIN");
  try {
    return impactOf(store, () => void store.retractSource(source));
  } finally {
    store.db.exec("ROLLBACK");
  }
}
