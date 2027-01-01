/**
 * What falls when a source does: everything provable before and after a
 * change, compared. Nothing is stored about conclusions, so there is nothing
 * to go stale; the next query simply can't use the retracted facts.
 */

import { Chainer } from "./chainer.js";
import type { Store } from "../db.js";

interface Conclusion {
  subject: string;
  relation: string;
  object: string;
  confidence: number;
}

export interface Impact {
  lost: Conclusion[];
  weakened: (Omit<Conclusion, "confidence"> & { before: number; after: number })[];
  /** A search hit its limit, so some effects may be missing. */
  incomplete: boolean;
}

function conclusions(store: Store, subjects: Set<string>, relations: Set<string>) {
  const out = new Map<string, Conclusion>();
  const chainer = new Chainer(store);
  let truncated = false;
  for (const subject of subjects) {
    for (const relation of relations) {
      for (const a of chainer.query({ subject, relation, object: "?o" })) {
        const object = a.bindings["?o"]!;
        out.set(`${subject}|${relation}|${object}`, { subject, relation, object, confidence: a.confidence });
      }
      truncated ||= chainer.truncated;
    }
  }
  return { out, truncated };
}

/** Run `change` and report which conclusions it removed or weakened. */
export function retractionImpact(store: Store, change: () => void): Impact {
  const subjects = new Set<string>();
  const relations = new Set(store.activeRules().map((r) => r.head.relation));
  for (const f of store.allFacts()) {
    subjects.add(f.subject);
    relations.add(f.relation);
  }
  const before = conclusions(store, subjects, relations);
  change();
  const after = conclusions(store, subjects, relations);

  const impact: Impact = { lost: [], weakened: [], incomplete: before.truncated || after.truncated };
  for (const [key, c] of before.out) {
    const now = after.out.get(key);
    if (!now) impact.lost.push(c);
    else if (now.confidence < c.confidence - 1e-9) {
      const { subject, relation, object } = c;
      impact.weakened.push({ subject, relation, object, before: c.confidence, after: now.confidence });
    }
  }
  return impact;
}
