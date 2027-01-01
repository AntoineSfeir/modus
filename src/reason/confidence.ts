/**
 * Combining several proofs of one answer into a single confidence.
 *
 * Plain noisy-OR, 1 − ∏(1 − cᵢ), assumes the proofs are independent. Proofs
 * often aren't: two rules reading the same sentence are still one sentence.
 * So each proof is treated as a set of uncertain events (the facts it cites
 * and the rule applications it makes), and we compute the probability that at
 * least one proof has all of its events hold. An event shared by several
 * proofs is counted once. With nothing shared, this is exactly noisy-OR.
 */

import type { ProofNode } from "../types.js";

/**
 * The exact computation is exponential in the number of proofs, so only the
 * strongest are combined. Leaving proofs out can only understate confidence.
 */
const MAX_COMBINED = 10;

/** One proof's evidence: event key → probability. */
type Evidence = Map<string, number>;

function collectEvidence(node: ProofNode, out: Evidence = new Map()): Evidence {
  const atom = (n: ProofNode) => `${n.goal.subject}|${n.goal.relation}|${n.goal.object}`;
  if (node.fact) {
    // Keyed by claim and document, not row id: one document stating the same
    // claim under two aliases is still one source.
    out.set(`fact:${atom(node)}|${node.fact.sourceDoc ?? ""}`, node.fact.confidence);
  } else if (node.rule) {
    const kids = node.children ?? [];
    out.set(`rule:${node.rule.id}:${atom(node)}<-${kids.map(atom).join(",")}`, node.rule.confidence);
    for (const kid of kids) collectEvidence(kid, out);
  } else if (node.computed) {
    for (const kid of node.children ?? []) collectEvidence(kid, out);
  }
  return out;
}

function isSubset(a: Evidence, b: Evidence): boolean {
  if (a.size > b.size) return false;
  for (const key of a.keys()) if (!b.has(key)) return false;
  return true;
}

/** P(at least one evidence set holds in full). */
function anyHolds(sets: Evidence[]): number {
  const [first, ...rest] = sets;
  if (!first) return 0;
  let p = 1;
  for (const prob of first.values()) p *= prob;
  if (rest.length === 0) return p;
  // P(A ∪ B) = P(A) + P(B) − P(A)·P(B | A); given A, its events are certain.
  const givenFirst = rest.map((s) => new Map([...s].filter(([key]) => !first.has(key))));
  return p + anyHolds(rest) - p * anyHolds(givenFirst);
}

/**
 * @param proofs  proofs of one answer, most confident first
 * @returns the combined confidence, and the proofs that aren't just another
 *          proof plus extra premises (in the same order)
 */
export function combineProofs(proofs: ProofNode[]): {
  confidence: number;
  minimal: ProofNode[];
} {
  const kept: { proof: ProofNode; evidence: Evidence }[] = [];
  // Smallest evidence first, so anything redundant meets what it contains.
  const bySize = proofs
    .map((proof, order) => ({ proof, order, evidence: collectEvidence(proof) }))
    .sort((a, b) => a.evidence.size - b.evidence.size || a.order - b.order);
  for (const item of bySize) {
    if (!kept.some((k) => isSubset(k.evidence, item.evidence))) kept.push(item);
  }
  kept.sort((a, b) => b.proof.confidence - a.proof.confidence);
  return {
    confidence: anyHolds(kept.slice(0, MAX_COMBINED).map((k) => k.evidence)),
    minimal: kept.map((k) => k.proof),
  };
}
