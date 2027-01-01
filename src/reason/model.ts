/**
 * The saturating engine: works out everything some relations say, to the end.
 *
 * The chainer searches backwards to a fixed depth and keeps every proof, which
 * suits short chains and corroboration. It can't support "there is no…": a
 * search that stopped early looks the same as one that found nothing. So
 * relations defined by recursive rules, or by rules that compare, calculate,
 * count, or rely on absence, are computed here instead, bottom-up until
 * nothing new follows. Each conclusion keeps its single best proof.
 *
 * Absence is concluded only from relations declared complete. For anything
 * else, "not recorded" means "unknown", and unknown proves nothing.
 *
 * Time is exact. If a door existed until March, "has no door" holds from April.
 */

import type { Store } from "../db.js";
import type { Atom, Bindings, Interval, Literal, ProofNode, Rule } from "../types.js";
import { ALWAYS, covers, intersect, segments, subtract } from "./interval.js";
import {
  calculate,
  compare,
  fromNumber,
  isArithmetic,
  isBuiltin,
  isComparison,
  isExtended,
  isVar,
  literalText,
  orderBody,
  toNumber,
} from "./literal.js";

/** Runaway rules (counting upwards forever) stop here, and say so. */
const MAX_ENTRIES = 200_000;
const MAX_JOINS = 5_000_000;

interface Entry {
  subject: string;
  object: string;
  proof: ProofNode;
  /** Replaced by a better proof. */
  dead: boolean;
}

export interface Solution {
  bindings: Bindings;
  proof: ProofNode;
}

class Table {
  private all: Entry[] = [];
  private bySubject = new Map<string, Entry[]>();
  private byObject = new Map<string, Entry[]>();
  private byPair = new Map<string, Entry[]>();

  /** Returns the new entry, or null if something at least as good is there. */
  add(subject: string, object: string, proof: ProofNode): Entry | null {
    const pair = JSON.stringify([subject, object]);
    const existing = this.byPair.get(pair) ?? [];
    for (const e of existing) {
      if (!e.dead && e.proof.confidence >= proof.confidence && covers(e.proof.interval, proof.interval)) return null;
    }
    for (const e of existing) {
      if (e.proof.confidence <= proof.confidence && covers(proof.interval, e.proof.interval)) e.dead = true;
    }
    const entry: Entry = { subject, object, proof, dead: false };
    this.insert(entry, pair);
    return entry;
  }

  insert(entry: Entry, pair = JSON.stringify([entry.subject, entry.object])): void {
    const push = (map: Map<string, Entry[]>, key: string) => {
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    };
    this.all.push(entry);
    push(this.bySubject, entry.subject);
    push(this.byObject, entry.object);
    push(this.byPair, pair);
  }

  match(subject: string, object: string): Entry[] {
    const list = isVar(subject)
      ? isVar(object)
        ? this.all
        : this.byObject.get(object)
      : isVar(object)
        ? this.bySubject.get(subject)
        : this.byPair.get(JSON.stringify([subject, object]));
    return (list ?? []).filter((e) => !e.dead && (subject !== object || !isVar(subject) || e.subject === e.object));
  }

  get size(): number {
    return this.all.length;
  }
}

interface CompiledRule {
  rule: Rule;
  head: Atom;
  body: Literal[];
}

const resolve = (term: string, b: Bindings): string => (isVar(term) ? (b[term] ?? term) : term);

function bind(b: Bindings, term: string, value: string): Bindings | null {
  if (!isVar(term)) return term === value ? b : null;
  const now = b[term];
  if (now !== undefined) return now === value ? b : null;
  return { ...b, [term]: value };
}

/** Relations a premise reads. */
const reads = (l: Literal): string[] => (isBuiltin(l) ? [] : l.of ? [l.relation, l.of] : [l.relation]);

export class Model {
  private rules = new Map<string, CompiledRule[]>();
  private tables = new Map<string, Table>();
  /** Relations that depend on each other, in one group; each group is computed together. */
  private group = new Map<string, Set<string>>();
  private handled = new Set<string>();
  private unreliable = new Set<string>();
  private joins = 0;
  private entries = 0;
  private closedCache = new Map<string, boolean>();

  /** Rules that were left out, and why. */
  readonly problems: string[] = [];
  /** Relations whose absence mattered but whose records aren't declared complete. */
  readonly unknown = new Set<string>();
  /** True once any computation stopped at a limit. */
  truncated = false;

  constructor(
    private store: Store,
    rules: Rule[],
  ) {
    const name = (t: string) => (isVar(t) ? t : store.resolveEntity(t));
    for (const rule of rules) {
      // A rule about relations in general can't be assigned to one of them.
      if (isVar(rule.head.relation) || rule.body.some((l) => isVar(l.relation))) continue;
      try {
        const body = orderBody(rule).map((l) => ({
          ...l,
          // Numbers and comparison operands aren't entities.
          subject: isBuiltin(l) ? l.subject : name(l.subject),
          object: isBuiltin(l) ? l.object : name(l.object),
        }));
        const list = this.rules.get(rule.head.relation) ?? [];
        list.push({ rule, body, head: { ...rule.head, subject: name(rule.head.subject), object: name(rule.head.object) } });
        this.rules.set(rule.head.relation, list);
      } catch (err) {
        this.problems.push(err instanceof Error ? err.message : String(err));
      }
    }
    this.findGroups();
  }

  /** Is this relation computed here rather than by backward search? */
  handles(relation: string): boolean {
    return this.handled.has(relation);
  }

  get handledRelations(): Iterable<string> {
    return this.handled;
  }

  // ── Which relations depend on which ─────────────────────────────────────────

  private findGroups(): void {
    // Tarjan's strongly connected components.
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const stack: string[] = [];
    const visit = (r: string) => {
      index.set(r, index.size);
      low.set(r, index.get(r)!);
      stack.push(r);
      for (const { body } of this.rules.get(r) ?? []) {
        for (const d of body.flatMap(reads)) {
          if (!index.has(d)) {
            visit(d);
            low.set(r, Math.min(low.get(r)!, low.get(d)!));
          } else if (stack.includes(d)) low.set(r, Math.min(low.get(r)!, index.get(d)!));
        }
      }
      if (low.get(r) === index.get(r)) {
        const members = new Set(stack.splice(stack.indexOf(r)));
        for (const m of members) this.group.set(m, members);
      }
    };
    for (const r of this.rules.keys()) if (!index.has(r)) visit(r);

    for (const [relation, rules] of this.rules) {
      const own = this.group.get(relation)!;
      // "True if not true" has no stable meaning, so such rules are left out.
      const sound = rules.filter(({ rule, body }) => {
        const bad = body.find((l) => (l.not || l.aggregate) && reads(l).some((d) => own.has(d)));
        if (bad) this.problems.push(`Rule "${rule.name}": "${literalText(bad)}" depends on the rule's own conclusion`);
        return !bad;
      });
      if (sound.length < rules.length) this.unreliable.add(relation);
      this.rules.set(relation, sound);
      if (rules.some(({ body }) => body.some((l) => isExtended(l) || own.has(l.relation)))) this.handled.add(relation);
    }
  }

  /** Is everything true of this relation known, so that silence means "no"? */
  isClosed(relation: string): boolean {
    const cached = this.closedCache.get(relation);
    if (cached !== undefined) return cached;
    this.closedCache.set(relation, true); // recursion: closed unless something else isn't
    const closed =
      this.store.isComplete(relation) &&
      !this.unreliable.has(relation) &&
      (this.rules.get(relation) ?? []).every(({ body }) => body.flatMap(reads).every((d) => this.isClosed(d)));
    if (!closed) {
      // Anything provisionally judged on this one's account must be rejudged.
      for (const [r, v] of this.closedCache) if (v) this.closedCache.delete(r);
    }
    this.closedCache.set(relation, closed);
    return closed;
  }

  // ── Computing relations ─────────────────────────────────────────────────────

  private table(relation: string): Table {
    const done = this.tables.get(relation);
    if (done) return done;
    const members = this.group.get(relation) ?? new Set([relation]);
    for (const m of members) this.tables.set(m, new Table());
    for (const m of members) {
      for (const { body } of this.rules.get(m) ?? []) {
        for (const d of body.flatMap(reads)) {
          this.table(d);
          if (this.unreliable.has(d)) this.unreliable.add(m);
        }
      }
    }

    let fresh = new Map<string, Table>();
    const add = (rel: string, subject: string, object: string, proof: ProofNode) => {
      const entry = this.tables.get(rel)!.add(subject, object, proof);
      if (!entry) return;
      this.entries++;
      if (!fresh.has(rel)) fresh.set(rel, new Table());
      fresh.get(rel)!.insert(entry);
    };
    for (const m of members) {
      for (const f of this.store.matchFacts({ subject: "?s", relation: m, object: "?o" })) {
        const interval = { from: f.validFrom, to: f.validTo };
        const goal = { subject: f.subject, relation: f.relation, object: f.object };
        add(m, f.subject, f.object, { goal, confidence: f.confidence, interval, fact: f });
      }
    }

    // First round: every rule against everything. After that, a rule can only
    // say something new by using something new.
    let first = true;
    while (first || fresh.size > 0) {
      const delta = fresh;
      fresh = new Map();
      for (const m of members) {
        for (const r of this.rules.get(m) ?? []) {
          if (first) this.fire(r, null, -1, (s, o, p) => add(m, s, o, p));
          else {
            r.body.forEach((l, i) => {
              const d = isExtended(l) ? undefined : delta.get(l.relation);
              if (d) this.fire(r, d, i, (s, o, p) => add(m, s, o, p));
            });
          }
        }
      }
      first = false;
      if (this.entries > MAX_ENTRIES || this.joins > MAX_JOINS) {
        this.truncated = true;
        for (const m of members) this.unreliable.add(m);
        this.closedCache.clear();
        break;
      }
    }
    return this.tables.get(relation)!;
  }

  /** Apply one rule, with premise `at` (if any) restricted to new entries. */
  private fire(
    { rule, head, body }: CompiledRule,
    delta: Table | null,
    at: number,
    emit: (subject: string, object: string, proof: ProofNode) => void,
  ): void {
    // Starting from what's new keeps each round proportional to it.
    const order = at < 0 ? body.map((_, i) => i) : [at, ...body.map((_, i) => i).filter((i) => i !== at)];
    const children: ProofNode[] = new Array(body.length);
    const found: [string, string, ProofNode][] = [];
    const step = (n: number, b: Bindings, interval: Interval, confidence: number): void => {
      if (++this.joins > MAX_JOINS) return;
      if (n === order.length) {
        const goal = { subject: resolve(head.subject, b), relation: head.relation, object: resolve(head.object, b) };
        if (isVar(goal.subject) || isVar(goal.object)) return;
        found.push([goal.subject, goal.object, { goal, confidence, interval, rule, children: [...children] }]);
        return;
      }
      const i = order[n]!;
      for (const s of this.solve(body[i]!, b, i === at ? delta : null)) {
        const when = intersect(interval, s.proof.interval);
        if (when === null) continue;
        children[i] = s.proof;
        step(n + 1, s.bindings, when, confidence * s.proof.confidence);
      }
    };
    step(0, {}, ALWAYS, rule.confidence);
    // Emitted afterwards, so a rule never reads a table while it grows.
    for (const f of found) emit(...f);
  }

  /** Every way this premise can hold, given what's already bound. */
  solve(l: Literal, b: Bindings, table: Table | null = null): Solution[] {
    const goal: Literal = { ...l, subject: resolve(l.subject, b), object: resolve(l.object, b) };
    if (isComparison(l)) return this.solveComparison(goal, b);
    if (isArithmetic(l)) {
      const value = calculate(goal.subject, l.relation, goal.object);
      const out = value === null ? null : this.bindResult(b, l.as!, value);
      return out ? [{ bindings: out, proof: computed(goal, `${literalText({ ...goal, as: value! })}`) }] : [];
    }
    if (l.not) return this.solveAbsence(goal, b);
    if (l.aggregate) return this.solveAggregate(goal, b);
    const out: Solution[] = [];
    for (const e of (table ?? this.table(l.relation)).match(goal.subject, goal.object)) {
      const withSubject = bind(b, goal.subject, e.subject);
      const bindings = withSubject && bind(withSubject, goal.object, e.object);
      if (bindings) out.push({ bindings, proof: e.proof });
    }
    return out;
  }

  /** A calculated number may be checked against a known one: 2 and 2.0 agree. */
  private bindResult(b: Bindings, term: string, value: string): Bindings | null {
    const now = resolve(term, b);
    return isVar(now) ? { ...b, [now]: value } : compare(now, "=", value) ? b : null;
  }

  private solveComparison(goal: Literal, b: Bindings): Solution[] {
    const { subject, relation, object } = goal;
    if (isVar(subject) || isVar(object)) {
      if (relation !== "=" || (isVar(subject) && isVar(object))) return [];
      const [variable, value] = isVar(subject) ? [subject, object] : [object, subject];
      return [{ bindings: { ...b, [variable]: value }, proof: computed(goal, `${variable} = ${value}`) }];
    }
    return compare(subject, relation, object) ? [{ bindings: b, proof: computed(goal, literalText(goal)) }] : [];
  }

  /** Can we say what this relation does NOT contain? If not, remember that it mattered. */
  private canDeny(relation: string): boolean {
    this.table(relation); // computing it may reveal that it's unreliable
    if (this.isClosed(relation)) return true;
    this.unknown.add(relation);
    return false;
  }

  private solveAbsence(goal: Literal, b: Bindings): Solution[] {
    if (!this.canDeny(goal.relation)) return [];
    const present = this.table(goal.relation).match(goal.subject, goal.object);
    const any = (t: string) => (isVar(t) ? "anything" : t);
    const text = `no record that ${any(goal.subject)} ${goal.relation} ${any(goal.object)}`;
    return subtract(ALWAYS, present.map((e) => e.proof.interval)).map((interval) => ({
      bindings: b,
      proof: computed(goal, `${text} (${goal.relation} is complete)`, interval),
    }));
  }

  private solveAggregate(goal: Literal, b: Bindings): Solution[] {
    const fn = goal.aggregate!;
    if (isVar(goal.subject) || !this.canDeny(goal.relation)) return [];
    if (goal.of && !this.canDeny(goal.of)) return [];
    const members = this.table(goal.relation).match(goal.subject, goal.object);
    const values = goal.of ? members.flatMap((m) => this.table(goal.of!).match(m.object, "?value")) : [];

    const out: Solution[] = [];
    const pieces = segments([...members, ...values].map((e) => e.proof.interval));
    for (const interval of pieces) {
      const within = (e: Entry) => covers(e.proof.interval, interval);
      const best = new Map<string, ProofNode>();
      for (const m of members.filter(within)) {
        const now = best.get(m.object);
        if (!now || now.confidence < m.proof.confidence) best.set(m.object, m.proof);
      }
      const numbers: number[] = [];
      const proofs = [...best.values()];
      let usable = true;
      if (goal.of) {
        for (const name of best.keys()) {
          // Exactly one number each; a missing or disputed one makes the total unknown.
          const own = values.filter((v) => v.subject === name && within(v));
          const agreed = own.every((v) => v.object === own[0]!.object);
          const n = own.length > 0 && agreed ? toNumber(own[0]!.object) : null;
          if (n === null) usable = false;
          else {
            numbers.push(n);
            proofs.push(own[0]!.proof);
          }
        }
      }
      if (!usable) continue;
      if ((fn === "min" || fn === "max") && numbers.length === 0) continue;
      const value =
        fn === "count"
          ? String(best.size)
          : fromNumber(
              fn === "sum"
                ? numbers.reduce((x, y) => x + y, 0)
                : numbers.reduce((x, y) => (fn === "min" ? Math.min(x, y) : Math.max(x, y))),
            );
      const bindings = this.bindResult(b, goal.as!, value);
      if (!bindings) continue;
      const last = out.at(-1);
      // Neighbouring stretches with the same answer for the same reasons are one.
      const text = literalText({ ...goal, object: "?", as: value });
      const same = last?.proof.computed === text && last.proof.children!.length === proofs.length && last.proof.children!.every((c, i) => c === proofs[i]);
      if (same) last.proof.interval = { from: last.proof.interval.from, to: interval.to };
      else {
        const confidence = proofs.reduce((c, p) => c * p.confidence, 1);
        out.push({ bindings, proof: { ...computed(goal, text, interval), confidence, children: proofs } });
      }
    }
    return out;
  }

  /** Conclusions drawn by rules (not plain facts) matching a goal, for the chainer. */
  derived(relation: string, subject: string, object: string): ProofNode[] {
    return this.table(relation)
      .match(subject, object)
      .filter((e) => e.proof.rule)
      .map((e) => e.proof);
  }
}

function computed(goal: Atom, text: string, interval: Interval = ALWAYS): ProofNode {
  const { subject, relation, object } = goal;
  return { goal: { subject, relation, object }, confidence: 1, interval, computed: text };
}
