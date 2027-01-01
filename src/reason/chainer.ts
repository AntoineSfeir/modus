/**
 * The frozen reasoning kernel: a depth-limited backward chainer with proof
 * trees, temporal validity, corroboration, and abduction.
 *
 * This file is the trust anchor of the system. It is deliberately boring:
 * no LLM calls, no heuristics, no mutation. Given the same facts and rules,
 * it always produces the same answers and the same proofs.
 *
 * Recursive rules, and rules that compare, calculate, count, or rely on
 * absence, are worked out to the end by the saturating engine in model.ts;
 * their conclusions arrive here as finished proofs.
 *
 * Temporal semantics: every fact carries a validity interval (null-bounded =
 * unbounded). A rule application is valid only where its premises' intervals
 * overlap; a proof's interval is the intersection of its leaves'. An `at`
 * date restricts proofs to facts valid on that date.
 */

import type {
  Answer,
  Atom,
  Bindings,
  Fact,
  Interval,
  MissingPremises,
  ProofNode,
  Rule,
} from "../types.js";
import type { Store } from "../db.js";
import { combineProofs } from "./confidence.js";
import { ALWAYS, contains, intersect } from "./interval.js";
import { isExtended, isVar } from "./literal.js";
import { Model } from "./model.js";
import { TypeSystem } from "./types.js";

const MAX_DEPTH = 8;
/**
 * Ceiling on proof states held per goal. Hitting it (or MAX_EXPANSIONS) sets
 * `truncated`, so callers can tell "none exist" from "stopped looking".
 */
const MAX_STATES = 2_000;
/** Abduction only needs a handful of small hypotheses, so it searches less. */
const MAX_ABDUCTION_STATES = 50;
/**
 * Hard ceiling on proof-search node expansions per query. Recursive rules
 * (which the evolution loop freely proposes) can otherwise blow up the search
 * exponentially; the budget keeps the kernel deterministic and
 * always-terminating.
 */
const MAX_EXPANSIONS = 20_000;
const MAX_ASSUMPTIONS = 2;

export { ALWAYS, contains, intersect, isVar };

// ── Unification ──────────────────────────────────────────────────────────────

/** Apply bindings to a term. */
function subst(term: string, b: Bindings): string {
  if (isVar(term)) {
    const bound = b[term];
    if (bound !== undefined) return subst(bound, b);
  }
  return term;
}

/** Apply bindings to an atom. */
export function substAtom(atom: Atom, b: Bindings): Atom {
  return {
    subject: subst(atom.subject, b),
    relation: subst(atom.relation, b),
    object: subst(atom.object, b),
  };
}

/** Unify two terms under existing bindings; returns extended bindings or null. */
function unifyTerm(a: string, bTerm: string, b: Bindings): Bindings | null {
  const x = subst(a, b);
  const y = subst(bTerm, b);
  if (x === y) return b;
  if (isVar(x)) return { ...b, [x]: y };
  if (isVar(y)) return { ...b, [y]: x };
  return null;
}

/** Unify a goal atom with a ground atom (fact) or rule head. */
function unifyAtom(goal: Atom, other: Atom, b: Bindings): Bindings | null {
  let out: Bindings | null = b;
  out = unifyTerm(goal.subject, other.subject, out);
  if (out === null) return null;
  out = unifyTerm(goal.relation, other.relation, out);
  if (out === null) return null;
  return unifyTerm(goal.object, other.object, out);
}

/** Rename a rule's variables so they can't collide with the query's. */
function freshen(rule: Rule, n: number): { head: Atom; body: Atom[] } {
  const rename = (t: string) => (isVar(t) ? `${t}__r${rule.id}_${n}` : t);
  const renameAtom = (a: Atom): Atom => ({
    subject: rename(a.subject),
    relation: rename(a.relation),
    object: rename(a.object),
  });
  return { head: renameAtom(rule.head), body: rule.body.map(renameAtom) };
}

// ── Proof search ─────────────────────────────────────────────────────────────

interface ProofState {
  bindings: Bindings;
  proof: ProofNode;
  /** Atoms assumed rather than established (abduction); unsubstituted. */
  assumptions: Atom[];
}

export interface QueryOptions {
  /** Restrict proofs to facts valid on this ISO date. */
  at?: string | null;
}

function proofHash(node: ProofNode): string {
  const own = node.fact ? `f${node.fact.id}` : node.computed ? `c${node.computed}` : node.assumed ? `a` : `r${node.rule?.id}`;
  const kids = (node.children ?? []).map(proofHash).join(",");
  return kids ? `${own}(${kids})` : own;
}

function countVars(atom: Atom): number {
  return [atom.subject, atom.relation, atom.object].filter(isVar).length;
}

/** Does this ground atom already appear somewhere in these subtrees? */
function provesItself(goal: Atom, children: ProofNode[]): boolean {
  return children.some(
    (c) =>
      (c.goal.subject === goal.subject &&
        c.goal.relation === goal.relation &&
        c.goal.object === goal.object) ||
      provesItself(goal, c.children ?? []),
  );
}

/** Rename leftover internal variables (?y__r3_17) to presentable ones (?something). */
function friendlyVars(atom: Atom): Atom {
  const pretty = (t: string) => (isVar(t) ? "?something" : t);
  return { subject: pretty(atom.subject), relation: atom.relation, object: pretty(atom.object) };
}

export class Chainer {
  private rules: Rule[];
  private counter = 0;
  private expansions = 0;
  private at: string | null = null;
  private assumptionBudget = 0;
  private maxStates = MAX_STATES;
  private hitLimit = false;
  /** Store lookups repeated within one query; cleared when the next begins. */
  private factCache = new Map<string, Fact[]>();
  private entityCache = new Map<string, string>();
  private model: Model | null = null;
  private modelVersion = "";

  /**
   * True if the last query or abduction stopped at a resource limit, so its
   * results may be incomplete. Proofs deeper than MAX_DEPTH are out of scope
   * by definition and do not set this.
   */
  get truncated(): boolean {
    return this.hitLimit || (this.model?.truncated ?? false);
  }

  /** Relations whose absence mattered somewhere but can't be assumed: not known to be complete. */
  get unknown(): string[] {
    return [...(this.model?.unknown ?? [])].sort();
  }

  /** Rules that can't be used, and why. */
  get problems(): string[] {
    return this.currentModel().problems;
  }

  private currentModel(): Model {
    const version = this.store.version();
    if (!this.model || this.modelVersion !== version) {
      this.model = new Model(this.store, this.rules);
      this.modelVersion = version;
    }
    return this.model;
  }

  /** Rules default to the store's active set; pass a set explicitly to score candidates. */
  constructor(
    private store: Store,
    rules?: Rule[],
  ) {
    this.rules = rules ?? store.activeRules();
  }

  /**
   * Prove a goal. Returns every distinct answer found within bounds, with
   * confidence combined over its proofs, most confident answer first.
   */
  query(goal: Atom, opts: QueryOptions = {}): Answer[] {
    const answers: Answer[] = [];
    for (const { bindings, proofs } of this.queryProofs(goal, opts)) {
      const { confidence, minimal } = combineProofs(proofs);
      const best = minimal[0];
      if (!best) continue;
      answers.push({
        bindings,
        proof: best,
        confidence,
        proofCount: minimal.length,
        interval: best.interval,
      });
    }
    answers.sort((a, b) => b.confidence - a.confidence);
    return answers;
  }

  /** Every distinct proof of every answer, most confident proof first. */
  queryProofs(
    goal: Atom,
    opts: QueryOptions = {},
  ): { bindings: Bindings; proofs: ProofNode[] }[] {
    this.resetSearch(MAX_STATES);
    this.at = opts.at ?? null;
    this.assumptionBudget = 0;
    const states = this.prove(goal, {}, 0, new Set());

    // Group states by resolved answer.
    const groups = new Map<string, { bindings: Bindings; proofs: ProofNode[] }>();
    for (const s of states) {
      const resolved = substAtom(goal, s.bindings);
      const key = `${resolved.subject}|${resolved.relation}|${resolved.object}`;
      let g = groups.get(key);
      if (!g) {
        const bindings: Bindings = {};
        for (const term of [goal.subject, goal.relation, goal.object]) {
          if (isVar(term)) bindings[term] = subst(term, s.bindings);
        }
        g = { bindings, proofs: [] };
        groups.set(key, g);
      }
      g.proofs.push(s.proof);
    }

    return [...groups.values()].map((g) => {
      const seen = new Set<string>();
      const distinct: ProofNode[] = [];
      for (const p of g.proofs) {
        const h = proofHash(p);
        if (seen.has(h)) continue;
        seen.add(h);
        distinct.push(p);
      }
      distinct.sort((a, b) => b.confidence - a.confidence);
      return { bindings: g.bindings, proofs: distinct };
    });
  }

  /**
   * Abduction: when a goal cannot be proven, find the smallest sets of
   * missing premises that would complete a proof. Returns up to five sets,
   * smallest first. The premises are resolved as far as bindings allow.
   */
  abduce(goal: Atom, opts: QueryOptions = {}): MissingPremises[] {
    this.resetSearch(MAX_ABDUCTION_STATES);
    this.at = opts.at ?? null;
    this.assumptionBudget = MAX_ASSUMPTIONS;
    const states = this.prove(goal, {}, 0, new Set());
    this.assumptionBudget = 0;

    const types = TypeSystem.of(this.store);
    const seen = new Set<string>();
    const out: MissingPremises[] = [];
    for (const s of states) {
      if (s.assumptions.length === 0) continue; // real proof, not a hypothesis
      const assume = s.assumptions.map((a) =>
        friendlyVars(substAtom(a, s.bindings)),
      );
      // Don't suggest finding evidence for something that makes no sense.
      if (!assume.every((a) => types.atomFits(a))) continue;
      const key = assume
        .map((a) => `${a.subject}|${a.relation}|${a.object}`)
        .sort()
        .join(";;");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ assume });
    }
    out.sort((a, b) => a.assume.length - b.assume.length);
    // Occam: only the smallest hypotheses are worth showing.
    const minSize = out[0]?.assume.length ?? 0;
    return out.filter((m) => m.assume.length === minSize).slice(0, 5);
  }

  private resolveTerm(term: string): string {
    if (isVar(term)) return term;
    let name = this.entityCache.get(term);
    if (name === undefined) {
      name = this.store.resolveEntity(term);
      this.entityCache.set(term, name);
    }
    return name;
  }

  /** Resolve constant entity terms through the alias table. */
  private canonicalize(atom: Atom): Atom {
    return {
      subject: this.resolveTerm(atom.subject),
      relation: atom.relation,
      object: this.resolveTerm(atom.object),
    };
  }

  private matchFacts(goal: Atom): Fact[] {
    // Variable names don't affect which facts match.
    const key = [goal.subject, goal.relation, goal.object]
      .map((t) => (isVar(t) ? "?" : t))
      .join("|");
    let facts = this.factCache.get(key);
    if (!facts) {
      facts = this.store.matchFacts(goal);
      this.factCache.set(key, facts);
    }
    return facts;
  }

  private resetSearch(maxStates: number): void {
    this.expansions = 0;
    this.hitLimit = false;
    this.maxStates = maxStates;
    this.currentModel();
    this.factCache.clear();
    this.entityCache.clear();
  }

  private prove(
    goal: Atom,
    bindings: Bindings,
    depth: number,
    visited: Set<string>,
  ): ProofState[] {
    if (depth > MAX_DEPTH) return [];
    if (++this.expansions > MAX_EXPANSIONS) {
      this.hitLimit = true;
      return [];
    }
    const current = this.canonicalize(substAtom(goal, bindings));
    const goalKey = `${current.subject}|${current.relation}|${current.object}`;
    if (visited.has(goalKey)) return []; // cycle guard
    const nextVisited = new Set(visited);
    nextVisited.add(goalKey);

    const results: ProofState[] = [];

    // 1. Ground facts.
    for (const fact of this.matchFacts(current)) {
      const interval: Interval = { from: fact.validFrom, to: fact.validTo };
      if (this.at !== null && !contains(interval, this.at)) continue;
      const factAtom: Atom = {
        subject: fact.subject,
        relation: fact.relation,
        object: fact.object,
      };
      const b = unifyAtom(current, factAtom, bindings);
      if (b === null) continue;
      if (results.length >= this.maxStates) {
        this.hitLimit = true;
        return results;
      }
      results.push({
        bindings: b,
        proof: { goal: factAtom, confidence: fact.confidence, interval, fact },
        assumptions: [],
      });
    }

    // 2. Conclusions the saturating engine has already worked out.
    const model = this.model!;
    const abducing = this.assumptionBudget > 0;
    const handled = isVar(current.relation)
      ? model.handledRelations
      : model.handles(current.relation)
        ? [current.relation]
        : [];
    for (const relation of handled) {
      for (const proof of model.derived(relation, current.subject, current.object)) {
        if (this.at !== null && !contains(proof.interval, this.at)) continue;
        const b = unifyAtom(current, proof.goal, bindings);
        if (b === null) continue;
        if (results.length >= this.maxStates) {
          this.hitLimit = true;
          return results;
        }
        results.push({ bindings: b, proof, assumptions: [] });
      }
    }

    // 3. Rules whose head unifies with the goal.
    for (const rule of this.rules) {
      // Finished above. Abduction still tries them, to see what they lack.
      if (model.handles(rule.head.relation) && !(abducing && !rule.body.some(isExtended))) continue;
      if (
        rule.head.relation !== current.relation &&
        !isVar(rule.head.relation) &&
        !isVar(current.relation)
      ) {
        continue;
      }
      const { head, body } = freshen(rule, this.counter++);
      const b0 = unifyAtom(current, this.canonicalize(head), bindings);
      if (b0 === null) continue;

      let partials: {
        bindings: Bindings;
        children: ProofNode[];
        assumptions: Atom[];
        interval: Interval;
      }[] = [{ bindings: b0, children: [], assumptions: [], interval: ALWAYS }];

      for (const bodyAtom of body) {
        const next: typeof partials = [];
        for (const p of partials) {
          const sub = this.prove(bodyAtom, p.bindings, depth + 1, nextVisited);
          // Abduction branch FIRST: assume this premise if nothing REALLY
          // established it (deeper assumption-laden paths don't count).
          // Putting the direct assumption ahead of recursive assumption
          // chains keeps minimal hypotheses from being crowded out by the
          // answer cap.
          const reallyProven = sub.some((s) => s.assumptions.length === 0);
          if (
            this.assumptionBudget > 0 &&
            p.assumptions.length < this.assumptionBudget &&
            !reallyProven
          ) {
            const resolved = substAtom(bodyAtom, p.bindings);
            if (countVars(resolved) <= 1) {
              next.push({
                bindings: p.bindings,
                children: [
                  ...p.children,
                  { goal: resolved, confidence: 1, interval: ALWAYS, assumed: true },
                ],
                assumptions: [...p.assumptions, bodyAtom],
                interval: p.interval,
              });
            }
          }
          for (const s of sub) {
            const merged = intersect(p.interval, s.proof.interval);
            if (merged === null) continue; // premises never hold at the same time
            if (p.assumptions.length + s.assumptions.length > MAX_ASSUMPTIONS) continue;
            if (next.length >= this.maxStates) {
              this.hitLimit = true;
              break;
            }
            next.push({
              bindings: s.bindings,
              children: [...p.children, s.proof],
              assumptions: [...p.assumptions, ...s.assumptions],
              interval: merged,
            });
          }
        }
        // Fewer assumptions first, so minimal hypotheses survive truncation.
        if (this.assumptionBudget > 0) {
          next.sort((a, b) => a.assumptions.length - b.assumptions.length);
        }
        partials = next;
        if (partials.length === 0) break;
      }

      for (const p of partials) {
        const proven = substAtom(current, p.bindings);
        // A proof that passes through its own conclusion adds nothing.
        if (provesItself(proven, p.children)) continue;
        if (results.length >= this.maxStates) {
          this.hitLimit = true;
          return results;
        }
        const confidence =
          rule.confidence * p.children.reduce((acc, c) => acc * c.confidence, 1);
        results.push({
          bindings: p.bindings,
          proof: {
            goal: proven,
            confidence,
            interval: p.interval,
            rule,
            children: p.children,
          },
          assumptions: p.assumptions,
        });
      }
    }

    return results;
  }
}

/** Render a proof tree as indented text, bottoming out in source citations. */
export function renderProof(node: ProofNode, indent = 0): string {
  const pad = "  ".repeat(indent);
  const goalStr = `${node.goal.subject} ${node.goal.relation} ${node.goal.object}`;
  const conf = node.confidence.toFixed(2);
  const when =
    node.interval.from || node.interval.to
      ? `  {${node.interval.from ?? "…"} → ${node.interval.to ?? "…"}}`
      : "";
  if (node.assumed) {
    return `${pad}? ${goalStr}  [assumed — not established]`;
  }
  if (node.computed) {
    const shown = (node.children ?? []).slice(0, 8);
    const more = (node.children?.length ?? 0) - shown.length;
    return [
      `${pad}✓ ${node.computed}${when}`,
      ...shown.map((c) => renderProof(c, indent + 1)),
      ...(more > 0 ? [`${pad}  …and ${more} more`] : []),
    ].join("\n");
  }
  if (node.fact) {
    const f: Fact = node.fact;
    const src = f.sourceDoc
      ? `${f.sourceDoc} — "${truncate(f.evidenceQuote ?? "", 80)}"`
      : `asserted (${f.extractor})`;
    return `${pad}✓ ${goalStr}  [${conf}]${when}  ← ${src}`;
  }
  const lines = [`${pad}✓ ${goalStr}  [${conf}]${when}  ← rule ${node.rule?.name}`];
  for (const child of node.children ?? []) {
    lines.push(renderProof(child, indent + 1));
  }
  return lines.join("\n");
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}
