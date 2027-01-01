/**
 * Learning a concept from examples: given things that are and aren't
 * something, find rules that tell them apart. Conditions can be a value, a
 * number above or below a limit, a count, having or lacking something, or a
 * fact about a neighbour. Deterministic, and no language model.
 *
 * This is sequential covering: find the best short rule, set aside the
 * examples it explains, and repeat. Each rule's confidence is estimated from
 * how it did on the examples, so one that fits three cases claims less than
 * one that fits forty.
 */

import type { Store } from "../db.js";
import { Chainer } from "../reason/chainer.js";
import { literalText, toNumber } from "../reason/literal.js";
import { Model } from "../reason/model.js";
import type { Atom, Literal } from "../types.js";

const BEAM = 30;
const MAX_CONDITIONS = 3;
const MAX_RULES = 6;
/** A rule explaining fewer examples than this is more likely luck. */
const MIN_EXPLAINED = 3;
const MAX_VALUES = 40;

export interface LearnedRule {
  name: string;
  head: Atom;
  body: Literal[];
  confidence: number;
  /** Training examples it gets right, and wrong. */
  right: number;
  wrong: number;
}

interface Condition {
  key: string;
  /** Premises, with ?v standing for a variable unique to this condition. */
  body: Literal[];
  holds: boolean[];
  /** For preferring simpler explanations. */
  cost: number;
}

/** The roundest number separating two values. */
function between(low: number, high: number): number {
  for (let digits = 0; digits < 12; digits++) {
    const n = Number(((low + high) / 2).toFixed(digits));
    if (n > low && n < high) return n;
  }
  return (low + high) / 2;
}

function conditions(store: Store, examples: string[], positive: boolean[], ignore: Set<string>): Condition[] {
  const out: Condition[] = [];
  const index = new Map(examples.map((e, i) => [e, i]));
  const add = (key: string, cost: number, body: Literal[], holds: boolean[]) => {
    const n = holds.filter(Boolean).length;
    // Something true of everything, or hardly anything, separates nothing.
    if (n >= MIN_EXPLAINED && n < examples.length) out.push({ key, cost, body, holds });
  };
  const thresholds = (values: (number | null)[], make: (op: string, limit: string, holds: boolean[]) => void) => {
    const sorted = values
      .flatMap((v, i) => (v === null ? [] : [{ v, yes: positive[i]! }]))
      .sort((a, b) => a.v - b.v);
    for (let i = 1; i < sorted.length; i++) {
      const [a, b] = [sorted[i - 1]!, sorted[i]!];
      if (a.v === b.v) continue;
      // Only where the answer changes, or might: ties hide changes.
      const mixed = (v: number) => new Set(sorted.filter((s) => s.v === v).map((s) => s.yes)).size > 1;
      if (a.yes === b.yes && !mixed(a.v) && !mixed(b.v)) continue;
      const limit = between(a.v, b.v);
      make("<", String(limit), values.map((v) => v !== null && v < limit));
      make(">", String(limit), values.map((v) => v !== null && v > limit));
    }
  };

  const rules = store.activeRules();
  const chainer = new Chainer(store);
  const model = new Model(store, rules);
  const relations = new Set([...store.allFacts().map((f) => f.relation), ...rules.map((r) => r.head.relation)]);
  const tables = new Map<string, [string, string][]>();
  for (const r of [...relations].filter((r) => !ignore.has(r)).sort()) {
    const answers = chainer.query({ subject: "?s", relation: r, object: "?o" });
    // A partial table would teach something false.
    if (!chainer.truncated) tables.set(r, answers.map((a) => [a.bindings["?s"]!, a.bindings["?o"]!]));
  }
  /** Values common enough to be a category rather than a name. */
  const common = (pairs: [string, string][]) => {
    const counts = new Map<string, number>();
    for (const [, o] of pairs) counts.set(o, (counts.get(o) ?? 0) + 1);
    return [...counts].filter(([, n]) => n >= MIN_EXPLAINED).sort((a, b) => b[1] - a[1]).slice(0, MAX_VALUES).map(([o]) => o);
  };
  const isNumeric = (pairs: [string, string][]) =>
    pairs.length > 0 && pairs.every(([, o]) => toNumber(o) !== null) && new Set(pairs.map(([s]) => s)).size === pairs.length;

  for (const [r, pairs] of tables) {
    const mine: string[][] = examples.map(() => []);
    for (const [s, o] of pairs) {
      const i = index.get(s);
      if (i !== undefined) mine[i]!.push(o);
    }
    if (mine.every((m) => m.length === 0)) continue;

    add(`${r} ?`, 1, [{ subject: "?x", relation: r, object: "?v" }], mine.map((m) => m.length > 0));
    if (isNumeric(pairs)) {
      thresholds(mine.map((m) => (m[0] === undefined ? null : toNumber(m[0]))), (op, limit, holds) =>
        add(`${r} ${op} ${limit}`, 1, [{ subject: "?x", relation: r, object: "?v" }, { subject: "?v", relation: op, object: limit }], holds));
    } else {
      for (const value of common(pairs)) {
        add(`${r} ${value}`, 1, [{ subject: "?x", relation: r, object: value }], mine.map((m) => m.includes(value)));
      }
    }
    if (model.isClosed(r)) {
      add(`no ${r}`, 1, [{ subject: "?x", relation: r, object: "?v", not: true }], mine.map((m) => m.length === 0));
      if (!isNumeric(pairs)) {
        thresholds(mine.map((m) => m.length), (op, limit, holds) =>
          add(`#${r} ${op} ${limit}`, 1.5, [
            { subject: "?x", relation: r, object: "?w", aggregate: "count", as: "?v" },
            { subject: "?v", relation: op, object: limit },
          ], holds));
      }
    }
    // One step away: what it's linked to, and what that is like.
    for (const [s, next] of tables) {
      if (isNumeric(next)) continue;
      const described = new Map<string, Set<string>>();
      for (const [a, b] of next) described.set(a, (described.get(a) ?? new Set()).add(b));
      if (!mine.some((m) => m.some((o) => described.has(o)))) continue;
      for (const value of common(next)) {
        add(`${r} ${s} ${value}`, 2, [{ subject: "?x", relation: r, object: "?v" }, { subject: "?v", relation: s, object: value }],
          mine.map((m) => m.some((o) => described.get(o)?.has(value))));
      }
    }
  }
  // Conditions true of exactly the same examples can't be told apart; keep the simplest.
  const distinct = new Map<string, Condition>();
  for (const c of out) {
    const pattern = c.holds.map(Number).join("");
    const now = distinct.get(pattern);
    if (!now || c.cost < now.cost) distinct.set(pattern, c);
  }
  return [...distinct.values()];
}

/**
 * @param examples names, each marked as being the thing or not
 * @param ignore   relations the rules may not use
 */
export function learnConcept(
  store: Store,
  head: { relation: string; object: string },
  examples: { name: string; positive: boolean }[],
  ignore: string[] = [],
): LearnedRule[] {
  const names = examples.map((e) => store.resolveEntity(e.name));
  const positive = examples.map((e) => e.positive);
  const all = conditions(store, names, positive, new Set([...ignore, head.relation]));
  const baseRate = positive.filter(Boolean).length / (positive.length || 1);
  const left = [...positive];
  const rules: LearnedRule[] = [];

  while (rules.length < MAX_RULES && left.some(Boolean)) {
    interface Partial { picks: Condition[]; holds: boolean[]; right: number; wrong: number; score: number; cost: number }
    const judge = (picks: Condition[], holds: boolean[]): Partial => {
      let [right, wrong] = [0, 0];
      holds.forEach((h, i) => {
        if (h && left[i]) right++;
        else if (h && !positive[i]) wrong++;
      });
      const cost = picks.reduce((sum, c) => sum + c.cost, 0);
      // How often it would be right on new cases, by Laplace's rule, starting from the base rate.
      const score = (right + 2 * baseRate) / (right + wrong + 2);
      return { picks, holds, right, wrong, score, cost };
    };
    const better = (a: Partial, b: Partial) => b.score - a.score || a.cost - b.cost || b.right - a.right;
    let beam: Partial[] = [judge([], positive.map(() => true))];
    let best: Partial | null = null;
    for (let depth = 0; depth < MAX_CONDITIONS; depth++) {
      const grown = new Map<string, Partial>();
      for (const p of beam) {
        for (const c of all) {
          if (p.picks.includes(c)) continue;
          const holds = p.holds.map((h, i) => h && c.holds[i]!);
          const next = judge([...p.picks, c], holds);
          if (next.right < MIN_EXPLAINED || (next.right === p.right && next.wrong === p.wrong)) continue;
          const pattern = holds.map(Number).join("");
          const same = grown.get(pattern);
          if (!same || next.cost < same.cost) grown.set(pattern, next);
        }
      }
      beam = [...grown.values()].sort(better).slice(0, BEAM);
      // A longer rule has to earn its extra condition.
      if (beam[0] && (!best || beam[0].score > best.score + 0.01)) best = beam[0];
      if (beam.length === 0) break;
    }
    if (!best || best.score <= Math.max(0.5, baseRate)) break;
    const { picks, holds, right, wrong, score } = best;
    const body = picks.flatMap((c, n) => {
      const own = (t: string | undefined) => (t === "?v" || t === "?w" ? `${t}${n}` : t);
      return c.body.map((l): Literal => ({ ...l, subject: own(l.subject)!, object: own(l.object)!, ...(l.as ? { as: own(l.as)! } : {}) }));
    });
    rules.push({
      name: `${head.relation}_${head.object}_${rules.length + 1}`.replace(/\W+/g, "_"),
      head: { subject: "?x", ...head },
      body,
      confidence: Number(score.toFixed(3)),
      right,
      wrong,
    });
    holds.forEach((h, i) => { if (h) left[i] = false; });
  }
  return rules;
}

export const describe = (r: LearnedRule): string =>
  `${r.head.subject} ${r.head.relation} ${r.head.object} if ${r.body.map(literalText).join(" and ")}`;
