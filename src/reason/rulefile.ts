/**
 * A readable format for rules:
 *
 *   complete: has_door, leads_to                 # nothing is missing from these
 *   exit [0.95]: ?r has_exit ?d :- ?r has_door ?d, ?d leads_to outside
 *   trapped:     ?r trapped yes :- ?r type room, not ?r has_exit ?any
 *   crowded:     ?r crowded yes :- count(?r holds ?p) = ?n, ?n > 50
 *   floor_area:  ?f area ?a :- ?f type floor, sum(?f has_room ?r, area_m2) = ?a
 *   per_person:  ?r space ?s :- ?r area_m2 ?a, ?r seats ?n, ?a / ?n = ?s
 *
 * As in goals, underscores in entity names stand for spaces.
 */

import { parseGoal } from "../goal.js";
import type { Atom, Literal, Rule } from "../types.js";
import { validateRule } from "./literal.js";

export type RuleDraft = Pick<Rule, "name" | "head" | "body" | "confidence">;

const AGGREGATE = /^(count|sum|min|max)\((.+)\)\s*=\s*(\?\w+)$/;

function splitPremises(body: string): string[] {
  const out: string[] = [""];
  let depth = 0;
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) out.push("");
    else out[out.length - 1] += ch;
  }
  return out.map((s) => s.trim());
}

function parseLiteral(text: string): Literal {
  const agg = AGGREGATE.exec(text);
  if (agg) {
    const [, fn, inner, as] = agg as unknown as [string, Literal["aggregate"], string, string];
    const [atom, of] = splitPremises(inner);
    return { ...parseGoal(atom!), aggregate: fn, ...(of ? { of } : {}), as };
  }
  if (text.startsWith("not ")) return { ...parseGoal(text.slice(4)), not: true };
  const sum = /^(\S+ [-+*/] \S+) = (\?\w+)$/.exec(text);
  if (sum) return { ...parseGoal(sum[1]!), as: sum[2]! };
  return parseGoal(text);
}

export function parseRules(text: string): { rules: RuleDraft[]; complete: string[] } {
  const rules: RuleDraft[] = [];
  const complete: string[] = [];
  // A rule may continue on the next line after a comma or ":-".
  const joined = text.replace(/(^|\s)#.*$/gm, "").replace(/(,|:-)[ \t]*\n\s*/g, "$1 ");
  for (const line of joined.split("\n").map((l) => l.trim())) {
    if (line === "") continue;
    const listed = /^complete:\s*(.+)$/.exec(line);
    if (listed) {
      const names = listed[1]!.split(/[\s,]+/).filter(Boolean);
      const bad = names.find((n) => !/^\w+$/.test(n));
      if (bad) throw new Error(`"${bad}" isn't a relation name, in: "${line}"`);
      complete.push(...names);
      continue;
    }
    const m = /^([\w-]+)\s*(?:\[([\d.]+)\])?\s*:\s+(.+?)\s+:-\s+(.+)$/.exec(line);
    if (!m) throw new Error(`Can't read this rule: "${line}"`);
    const [, name, confidence, head, body] = m as unknown as [string, string, string?, string?, string?];
    const c = confidence === undefined ? 1 : Number(confidence);
    if (!(c > 0 && c <= 1)) throw new Error(`Rule "${name}": confidence must be above 0 and at most 1`);
    const rule: RuleDraft = {
      name,
      head: parseGoal(head!) as Atom,
      body: splitPremises(body!).map(parseLiteral),
      confidence: c,
    };
    validateRule(rule);
    rules.push(rule);
  }
  return { rules, complete };
}
