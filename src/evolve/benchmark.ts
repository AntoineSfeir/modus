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
    const answers = chainer.query(q.goal);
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
 * Strictly better: more correct answers, no new spurious ones. A candidate
 * that newly overruns the search limits can't show the latter, so it fails.
 */
export function improves(candidate: BenchmarkResult, base: BenchmarkResult): boolean {
  if (candidate.truncated && !base.truncated) return false;
  return candidate.correct > base.correct && candidate.spurious <= base.spurious;
}
