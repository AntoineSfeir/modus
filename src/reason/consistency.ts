/**
 * Contradiction sweep: for every functional constraint ("a subject has at
 * most one object for this relation at any one time"), derive everything the
 * graph plus rules can conclude and flag subjects with conflicting objects
 * whose validity intervals overlap. Each side of a conflict arrives with its
 * full proof, so a contradiction points directly at the extraction or rule
 * that caused it.
 *
 * Subjects are checked one at a time, so the search limits apply per subject
 * rather than to the whole graph. Any subject that still hits one is reported
 * as incomplete instead of being passed off as consistent.
 */

import { Chainer, intersect, isVar } from "./chainer.js";
import type { Store } from "../db.js";
import type { Contradiction, ProofNode, Rule, SweepResult } from "../types.js";

/** The first pair of proofs whose claims hold at the same time, if any. */
function overlapping(a: ProofNode[], b: ProofNode[]): [ProofNode, ProofNode] | null {
  for (const p of a) {
    for (const q of b) {
      if (intersect(p.interval, q.interval) !== null) return [p, q];
    }
  }
  return null;
}

export function sweep(store: Store, rules: Rule[] = store.activeRules()): SweepResult {
  const contradictions: Contradiction[] = [];
  const incomplete: SweepResult["incomplete"] = [];

  const entities = new Set<string>();
  for (const f of store.allFacts()) {
    entities.add(f.subject);
    entities.add(f.object);
  }
  // A rule can also conclude something about an entity named only in the rule.
  for (const r of rules) {
    for (const a of [r.head, ...r.body]) {
      for (const term of [a.subject, a.object]) {
        if (!isVar(term)) entities.add(store.resolveEntity(term));
      }
    }
  }

  for (const c of store.constraints()) {
    if (c.type !== "functional") continue;
    const chainer = new Chainer(store, rules);

    for (const subject of entities) {
      const answers = chainer.queryProofs({ subject, relation: c.relation, object: "?o" });
      if (chainer.truncated) incomplete.push({ relation: c.relation, subject });

      const conflicting = new Map<string, ProofNode>();
      for (let i = 0; i < answers.length; i++) {
        for (let j = i + 1; j < answers.length; j++) {
          const a = answers[i]!;
          const b = answers[j]!;
          const pair = overlapping(a.proofs, b.proofs);
          if (!pair) continue;
          const [ao, bo] = [a.bindings["?o"] ?? "?", b.bindings["?o"] ?? "?"];
          if (!conflicting.has(ao)) conflicting.set(ao, pair[0]);
          if (!conflicting.has(bo)) conflicting.set(bo, pair[1]);
        }
      }
      if (conflicting.size > 0) {
        contradictions.push({
          relation: c.relation,
          subject,
          objects: [...conflicting.keys()],
          proofs: [...conflicting.values()],
        });
      }
    }
  }

  return { contradictions, incomplete };
}
