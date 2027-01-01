/**
 * Curiosity: when a question can't be answered, work out which facts would
 * have to be looked up first. Follows each rule that could answer it, using
 * what is already known, up to the first premise nothing is known about.
 */

import type { Store } from "../db.js";
import { Chainer } from "../reason/chainer.js";
import { isExtended, isVar, orderBody } from "../reason/literal.js";
import type { Atom, Bindings } from "../types.js";

const MAX_DEPTH = 5;
/** Of many partial answers, only a few are worth following up. */
const MAX_BRANCHES = 5;

/**
 * @param canLookUp whether a relation can be looked up anywhere
 * @returns facts to look up, each with a named subject, most direct first
 */
export function needs(store: Store, goal: Atom, canLookUp: (relation: string) => boolean): Atom[] {
  const chainer = new Chainer(store);
  const rules = store.activeRules();
  const found = new Map<string, Atom>();
  const visited = new Set<string>();

  const visit = (atom: Atom, depth: number): void => {
    const shape = (t: string) => (isVar(t) ? "?" : t);
    const key = `${shape(atom.subject)}|${atom.relation}|${shape(atom.object)}`;
    if (depth > MAX_DEPTH || visited.has(key)) return;
    visited.add(key);
    if (canLookUp(atom.relation) && !isVar(atom.subject)) {
      found.set(`${atom.subject}|${atom.relation}`, { subject: atom.subject, relation: atom.relation, object: "?" });
    }
    for (const rule of rules) {
      if (rule.head.relation !== atom.relation) continue;
      const start: Bindings = {};
      let fits = true;
      for (const [term, given] of [[rule.head.subject, atom.subject], [rule.head.object, atom.object]] as const) {
        if (isVar(given)) continue;
        if (isVar(term)) fits &&= start[term] === undefined || start[term] === given;
        else fits &&= store.resolveEntity(term) === store.resolveEntity(given);
        if (isVar(term)) start[term] = given;
      }
      if (!fits) continue;
      let partial: Bindings[] = [start];
      for (const l of orderBody(rule)) {
        // Calculations and absences need nothing looked up themselves.
        if (isExtended(l)) break;
        const next: Bindings[] = [];
        for (const b of partial) {
          const term = (t: string) => (isVar(t) ? (b[t] ?? t) : t);
          const premise = { subject: term(l.subject), relation: l.relation, object: term(l.object) };
          const answers = chainer.query(premise);
          if (answers.length === 0) visit(premise, depth + 1);
          for (const a of answers) next.push({ ...b, ...a.bindings });
        }
        partial = next.slice(0, MAX_BRANCHES);
      }
    }
  };
  visit(goal, 0);
  return [...found.values()];
}
