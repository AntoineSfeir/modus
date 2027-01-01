/**
 * The fitness function: run every eval question through the chainer with a
 * given rule set and count what came back.
 *
 * `expected` on a question is treated as exhaustive: an answer that matches no
 * expected binding counts as spurious. That is what lets the empirical gate
 * reject rules that are "productive but wrong".
 */

import { Chainer } from "../reason/chainer.js";
import type { Store } from "../db.js";
import type { EvalQuestion, Rule } from "../types.js";
import { grade, type Grade } from "./grade.js";

export interface QuestionScore extends Grade {
  questionId: number;
}

export interface BenchmarkResult {
  correct: number;
  expectedTotal: number;
  spurious: number;
  /** Some question's search hit a limit, so spurious answers may be uncounted. */
  truncated: boolean;
  perQuestion: QuestionScore[];
}

export function benchmark(
  store: Store,
  questions: EvalQuestion[],
  rules: Rule[],
): BenchmarkResult {
  const result: BenchmarkResult = {
    correct: 0,
    expectedTotal: 0,
    spurious: 0,
    truncated: false,
    perQuestion: [],
  };

  for (const q of questions) {
    const chainer = new Chainer(store, rules);
    const answers = chainer.query(q.goal, { at: q.at });
    if (chainer.truncated) result.truncated = true;
    const g = grade(q, answers.map((a) => a.bindings), (n) => store.resolveEntity(n));
    result.correct += g.found;
    result.expectedTotal += g.expected;
    result.spurious += g.spurious;
    result.perQuestion.push({ questionId: q.id, ...g });
  }

  return result;
}

/**
 * How a candidate earns its place.
 *
 *   strict    more correct answers and no new unexpected ones. Right when the
 *             answer key is complete.
 *   balanced  a higher F1: extras are tolerated if enough correct answers come
 *             with them. For real-world keys, which are never complete: there,
 *             "unexpected" often just means "true, but nobody wrote it down".
 */
export type Gate = "strict" | "balanced";

function f1(r: BenchmarkResult): number {
  const total = r.expectedTotal + r.correct + r.spurious;
  return total === 0 ? 0 : (2 * r.correct) / total;
}

/**
 * Whichever gate, a candidate that newly overruns the search limits fails:
 * its unexpected answers can't be counted.
 */
export function improves(
  candidate: BenchmarkResult,
  base: BenchmarkResult,
  gate: Gate = "strict",
): boolean {
  if (candidate.truncated && !base.truncated) return false;
  if (candidate.correct <= base.correct) return false;
  return gate === "strict" ? candidate.spurious <= base.spurious : f1(candidate) > f1(base);
}

/** Of two candidates that both improve on the baseline, is `a` the better? */
export function beats(a: BenchmarkResult, b: BenchmarkResult, gate: Gate = "strict"): boolean {
  if (gate === "balanced") return f1(a) > f1(b);
  return a.correct > b.correct || (a.correct === b.correct && a.spurious < b.spurious);
}
