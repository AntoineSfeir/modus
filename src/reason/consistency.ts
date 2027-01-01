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
import { isBuiltin } from "./literal.js";
import type { Store } from "../db.js";
import type { Contradiction, ProofNode, Rule, SweepResult } from "../types.js";

/** Every pair of proofs, one from each side, whose claims hold at the same time. */
function overlapping(a: ProofNode[], b: ProofNode[]): [ProofNode, ProofNode][] {
  return a.flatMap((p) =>
    b.filter((q) => intersect(p.interval, q.interval) !== null).map((q): [ProofNode, ProofNode] => [p, q]),
  );
}

/** The documents a proof ultimately rests on. */
export function proofSources(node: ProofNode): string[] {
  const docs = new Set<string>();
  const visit = (n: ProofNode) => {
    if (n.fact?.sourceDoc) docs.add(n.fact.sourceDoc);
    n.children?.forEach(visit);
  };
  visit(node);
  return [...docs].sort();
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
    for (const a of [r.head, ...r.body.filter((l) => !isBuiltin(l))]) {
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
      const sources: [string[], string[]][] = [];
      for (let i = 0; i < answers.length; i++) {
        for (let j = i + 1; j < answers.length; j++) {
          const a = answers[i]!;
          const b = answers[j]!;
          const pairs = overlapping(a.proofs, b.proofs);
          const pair = pairs[0];
          if (!pair) continue;
          for (const [p, q] of pairs) sources.push([proofSources(p), proofSources(q)]);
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
          sources,
        });
      }
    }
  }

  return { contradictions, incomplete };
}
