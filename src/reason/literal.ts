/**
 * Rule premises beyond plain facts: comparisons, arithmetic, absence, and
 * counting. Each is still a (subject, relation, object) triple with at most a
 * few extra fields, so rules are stored and displayed as before.
 */

import type { Atom, Literal, Rule } from "../types.js";

export const isVar = (term: string): boolean => term.startsWith("?");

const COMPARISONS = new Set(["<", "<=", ">", ">=", "=", "!="]);
const ARITHMETIC = new Set(["+", "-", "*", "/"]);

export const isComparison = (l: Atom): boolean => COMPARISONS.has(l.relation);
export const isArithmetic = (l: Atom): boolean => ARITHMETIC.has(l.relation);
/** Answered by calculation alone, never by looking anything up. */
export const isBuiltin = (l: Atom): boolean => isComparison(l) || isArithmetic(l);
/** A premise only the saturating engine can evaluate. */
export const isExtended = (l: Literal): boolean => isBuiltin(l) || l.not === true || l.aggregate !== undefined;

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function toNumber(s: string): number | null {
  return NUMBER.test(s) ? Number(s) : null;
}

/** Trims binary rounding noise, so 0.1 + 0.2 is stored as 0.3. */
export function fromNumber(n: number): string {
  return String(Number(n.toPrecision(12)));
}

/** Null when the two can't be ordered: a name has no size. */
export function compare(a: string, op: string, b: string): boolean | null {
  const [x, y] = [toNumber(a), toNumber(b)];
  if (op === "=" || op === "!=") {
    const same = x !== null && y !== null ? x === y : a === b;
    return op === "=" ? same : !same;
  }
  const order =
    x !== null && y !== null ? x - y : DATE.test(a) && DATE.test(b) ? (a < b ? -1 : a > b ? 1 : 0) : null;
  if (order === null) return null;
  return op === "<" ? order < 0 : op === "<=" ? order <= 0 : op === ">" ? order > 0 : order >= 0;
}

export function calculate(a: string, op: string, b: string): string | null {
  const [x, y] = [toNumber(a), toNumber(b)];
  if (x === null || y === null) return null;
  const n = op === "+" ? x + y : op === "-" ? x - y : op === "*" ? x * y : x / y;
  return Number.isFinite(n) ? fromNumber(n) : null;
}

const atomText = (a: Atom) => `${a.subject} ${a.relation} ${a.object}`;

export function literalText(l: Literal): string {
  if (l.aggregate) {
    return `${l.aggregate}(${atomText(l)}${l.of ? `, ${l.of}` : ""}) = ${l.as}`;
  }
  if (isArithmetic(l)) return `${atomText(l)} = ${l.as}`;
  return `${l.not ? "not " : ""}${atomText(l)}`;
}

const varsOf = (terms: (string | undefined)[]) => terms.filter((t): t is string => t !== undefined && isVar(t));

/**
 * Put a rule's premises in an order they can be evaluated in: each
 * calculation or absence check as soon as its inputs are known, everything
 * else as written. Throws if that's impossible.
 */
export function orderBody(rule: Pick<Rule, "name" | "head" | "body">): Literal[] {
  const fail = (why: string) => new Error(`Rule "${rule.name}": ${why}`);
  const uses = new Map<string, number>();
  const count = (terms: (string | undefined)[]) => {
    for (const v of new Set(varsOf(terms))) uses.set(v, (uses.get(v) ?? 0) + 1);
  };
  count([rule.head.subject, rule.head.object]);
  for (const l of rule.body) count([l.subject, l.object, l.as]);

  const known = new Set<string>();
  const ready = (l: Literal): boolean => {
    const has = (t: string) => !isVar(t) || known.has(t);
    if (l.aggregate) return has(l.subject);
    // A variable used nowhere else means "anything at all".
    if (l.not) return [l.subject, l.object].every((t) => has(t) || uses.get(t) === 1);
    if (l.relation === "=") return has(l.subject) || has(l.object);
    if (isBuiltin(l)) return has(l.subject) && has(l.object);
    return true;
  };

  for (const l of rule.body) {
    if (l.not && (l.aggregate || isBuiltin(l))) throw fail(`"not" can't be used on ${literalText({ ...l, not: false })}`);
    if (l.aggregate && (!l.as || !isVar(l.object))) throw fail(`${l.aggregate} needs something to go over and a result`);
    if (l.aggregate && uses.get(l.object)! > 1) throw fail(`${l.object} is used up by ${l.aggregate} and can't be used elsewhere`);
    if (l.aggregate && l.aggregate !== "count" && !l.of) throw fail(`${l.aggregate} needs to know which number to use`);
    if (isArithmetic(l) && !l.as) throw fail(`${atomText(l)} needs a result`);
    if (isVar(l.relation) && isExtended(l)) throw fail("the relation must be named here");
  }

  const waiting = [...rule.body];
  const ordered: Literal[] = [];
  while (waiting.length > 0) {
    let i = waiting.findIndex((l) => isExtended(l) && ready(l));
    if (i < 0) i = waiting.findIndex((l) => !isExtended(l));
    if (i < 0) throw fail(`nothing gives a value to the variables in "${literalText(waiting[0]!)}"`);
    const [l] = waiting.splice(i, 1) as [Literal];
    ordered.push(l);
    if (!l.not) varsOf(l.aggregate ? [l.subject, l.as] : [l.subject, l.object, l.as]).forEach((v) => known.add(v));
  }
  return ordered;
}

/** Throws if the rule can't be evaluated, or could conclude something it never pins down. */
export function validateRule(rule: Pick<Rule, "name" | "head" | "body">): void {
  orderBody(rule);
  const given = new Set(
    rule.body.filter((l) => !l.not).flatMap((l) => (l.aggregate ? [l.subject, l.as] : [l.subject, l.relation, l.object, l.as])),
  );
  for (const v of varsOf([rule.head.subject, rule.head.relation, rule.head.object])) {
    if (!given.has(v)) throw new Error(`Rule "${rule.name}": nothing gives a value to ${v} in the conclusion`);
  }
}
