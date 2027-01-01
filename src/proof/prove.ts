/**
 * Works out why a theorem is true. The text says what to draw and which cases
 * to look at; finding the reasons is done here, by trying the theorems already
 * checked on every triangle there is. Every conclusion goes through the kernel.
 */

import { angle, type Fact, Kernel, length, type Theorem } from "./kernel.js";
import { type Entry, sayFact, type Step } from "./language.js";

export interface Reason {
  says: string;
  /** A rule or a theorem, and for a theorem, the points it was used on. */
  because: string;
  on?: string[];
  /** Places of other reasons in the list. */
  from: number[];
}
export interface Checked {
  name: string;
  says: string;
  kind: Entry["kind"];
  ok: boolean;
  /** What couldn't be shown, or what was wrong. */
  problem?: string;
  /** The axioms and theorems it was concluded from. */
  uses: string[];
  /** Everything needed, in order. */
  reasons: Reason[];
  /** Everything concluded about the figure, needed or not. */
  known: Fact[];
}

/** Theorems tried everywhere, without being told to. */
export const EVERYWHERE = ["I.4", "I.5", "I.6", "I.8", "I.13"];

export class Prover {
  constructor(private library: Map<string, Theorem>) {}

  /** What has been used on each figure: once is enough. */
  private used = new WeakMap<Kernel, Set<string>>();

  usedOn(k: Kernel): Set<string> {
    let used = this.used.get(k);
    if (!used) this.used.set(k, (used = new Set()));
    return used;
  }

  private tryEverywhere(k: Kernel): boolean {
    let added = false;
    const used = this.usedOn(k);
    const use = (name: string, points: string[], key = `${name} ${points.join("")}`) => {
      const t = this.library.get(name);
      if (!t || used.has(key)) return;
      const result = k.apply(t, new Map(t.points.map((p, i) => [p, points[i]!])));
      if (result !== "no") used.add(key);
      if (result === "new") added = true;
    };
    /** Which corner goes with which, however it's written. */
    const match = (a: string[], b: string[]) => [a.map((p, i) => p + b[i]!).sort().join(" "), b.map((p, i) => p + a[i]!).sort().join(" ")].sort()[0]!;
    const [sas, sss, angles] = [new Map<string, string[][]>(), new Map<string, string[][]>(), EVERYWHERE.filter((n) => this.library.has(n))];
    const put = (m: Map<string, string[][]>, key: string, v: string[]) => void (m.get(key)?.push(v) ?? m.set(key, [v]));
    for (const { at } of k.placed("triangle")) {
      for (const [i, j, l] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const) {
        const [v, x, y] = [at[i]!, at[j]!, at[l]!];
        const [vx, vy, xy] = [length(v, x), length(v, y), length(x, y)].map((q) => k.simplest(q));
        put(sas, `${vx}|${vy}|${k.simplest(angle(x, v, y))}`, [v, x, y]);
        put(sss, `${vx}|${vy}|${xy}`, [v, x, y]);
        if (j > l) continue;
        if (vx === vy && angles.includes("I.5")) use("I.5", [v, x, y]);
        if (angles.includes("I.6") && k.simplest(angle(v, x, y)) === k.simplest(angle(v, y, x))) use("I.6", [v, x, y]);
      }
    }
    for (const [name, groups] of [["I.4", sas], ["I.8", sss]] as const) {
      if (!angles.includes(name)) continue;
      for (const group of groups.values()) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) use(name, [...group[i]!, ...group[j]!], match(group[i]!, group[j]!));
    }
    if (angles.includes("I.13")) {
      for (const { at } of k.placed("between")) for (const p of k.names) if (!at.includes(p) && k.holds({ kind: "triangle", at: [at[0]!, at[2]!, p] })) use("I.13", [...at, p]);
    }
    return added;
  }

  /** Keep going until the goals are reached or there's nothing more to find. */
  think(k: Kernel, done: () => boolean): boolean {
    for (let round = 0; round < 60; round++) {
      while (k.consequences());
      if (done()) return true;
      if (!this.tryEverywhere(k)) return false;
    }
    return false;
  }

  run(k: Kernel, steps: Step[], goals: Fact[]): boolean {
    const finished = () => k.holds({ kind: "absurd" }) !== null || (goals.every((g) => g.kind !== "absurd" && missing(k, [g]).length === 0));
    for (const step of steps) {
      const fail = (why: string) => new Error(`line ${step.line}: ${why}`);
      if (step.do === "use") {
        const t = this.library.get(step.theorem);
        if (!t) throw fail(`${step.theorem} hasn't been shown yet`);
        if (step.with.length !== t.points.length) throw fail(`${t.name} is about ${t.points.length} points`);
        if (step.makes.length !== t.makes.length) throw fail(`${t.name} makes ${t.makes.length} points`);
        const to = new Map([...t.points.map((p, i) => [p, step.with[i]!] as const), ...t.makes.map((p, i) => [p, step.makes[i]!] as const)]);
        let used = false;
        const attempt = () => used || (used = k.apply(t, to) !== "no");
        if (!attempt() && !this.think(k, attempt)) throw fail(`${t.name} doesn't apply here`);
        continue;
      }
      this.think(k, () => false);
      if (finished()) return true;
      if (step.split.by === "meet") {
        const { at, point } = step.split;
        const branch = k.supposeMeeting(at, point);
        if (!this.run(branch, step.cases[0]?.steps ?? [], [{ kind: "absurd" }]) || !k.never(at, branch)) throw fail("nothing says they can't meet");
        continue;
      }
      const wanted = step.so.length > 0 ? step.so : goals;
      const s = step.split;
      const either = s.by === "where" ? k.known().map((x) => x.fact).filter((f) => f.kind === "either" && f.of.some((o) => "at" in o && o.at.includes(s.point))).at(-1) : undefined;
      if (s.by === "where" && !either) throw fail(`there's nothing to say where ${s.point} is`);
      const split = s.by === "where" ? { by: "either" as const, fact: either! } : s;
      const options = k.options(split);
      if (!options) throw fail("these might not be the only cases");
      const branches = options.facts.map((o) => {
        const branch = k.suppose(o);
        this.used.set(branch, new Set(this.usedOn(k)));
        const mine = step.cases.find((c) => sayFact(c.when) === sayFact(o));
        if (!this.run(branch, mine?.steps ?? [], wanted)) {
          throw fail(`if ${sayFact(o)}, it doesn't follow that ${missing(branch, wanted).map(sayFact).join(", ")}`);
        }
        return branch;
      });
      const stray = step.cases.find((c) => !options.facts.some((o) => sayFact(o) === sayFact(c.when)));
      if (stray) throw fail(`"${sayFact(stray.when)}" isn't one of the cases`);
      if (!k.cases(split, branches, wanted)) throw fail("the cases don't settle it");
    }
    return this.think(k, finished) || finished();
  }
}

/** Everything that can be worked out about a figure, with nothing added to it. */
export function consider(points: string[], given: Fact[], library: Map<string, Theorem>): Fact[] {
  const k = Kernel.start(points, given);
  new Prover(library).run(k, [], [{ kind: "absurd" }]);
  const all = k.known().map((x) => x.fact);
  return k.holds({ kind: "absurd" }) ? [...all, { kind: "absurd" }] : all;
}

export const missing = (k: Kernel, goals: Fact[]): Fact[] => goals.filter((g) => !k.holds(g));

/**
 * Something can be made in a different way in each case, if one of the cases has
 * to be true whatever the figure. Then each is a theorem of its own, with the
 * case as one more thing given. Null if the proof isn't of that kind.
 */
function makeInCases(entry: Entry, library: Map<string, Theorem>): Checked | null {
  const [first, ...rest] = entry.steps;
  if (entry.makes.length === 0 || first?.do !== "split" || first.so.length > 0) return null;
  const { split } = first;
  if (split.by !== "place" && split.by !== "size") return null;
  const options = Kernel.start(entry.points, entry.given).options(split)!.facts;
  const parts = options.map((o) => {
    const steps = first.cases.find((c) => sayFact(c.when) === sayFact(o))?.steps ?? [];
    return check({ ...entry, given: [...entry.given, o], steps: [...steps, ...rest] }, library);
  });
  const result = { name: entry.name, says: entry.says, kind: entry.kind };
  const failed = parts.findIndex((p) => !p.ok);
  if (failed >= 0) return { ...result, ok: false, problem: `if ${sayFact(options[failed]!)}: ${parts[failed]!.problem}`, uses: [], reasons: [], known: [] };
  const reasons: Reason[] = [];
  for (const p of parts) {
    const before = reasons.length;
    reasons.push(...p.reasons.map((r) => ({ ...r, from: r.from.map((f) => f + before) })));
  }
  // Only what's true whichever case it is.
  const known = parts[0]!.known.filter((f) => parts.every((p) => p.known.some((g) => sayFact(g) === sayFact(f))));
  return { ...result, ok: true, uses: [...new Set(parts.flatMap((p) => p.uses))], reasons, known };
}

export function check(entry: Entry, library: Map<string, Theorem>): Checked {
  const result = { name: entry.name, says: entry.says, kind: entry.kind };
  if (entry.kind !== "theorem") return { ...result, ok: true, uses: [], reasons: [], known: [] };
  const apart = makeInCases(entry, library);
  if (apart) return apart;
  const k = Kernel.start(entry.points, entry.given);
  const bad = (problem: string): Checked => ({ ...result, ok: false, problem, uses: [], reasons: [], known: [] });
  try {
    if (!new Prover(library).run(k, entry.steps, entry.show)) {
      const first = k.holds({ kind: "absurd" }) ? "" : missing(k, entry.show).map(sayFact).join(", ");
      return bad(`it doesn't follow that ${first}`);
    }
  } catch (err) {
    return bad((err as Error).message);
  }
  for (const p of entry.makes) if (!k.names.includes(p)) return bad(`${p} was never made`);
  const from: number[] = [];
  const absurd = k.holds({ kind: "absurd" });
  for (const g of entry.show) {
    const why = absurd ?? k.holds(g);
    if (!why) return bad(`it doesn't follow that ${sayFact(g)}`);
    from.push(...why);
  }
  const needed = new Set<number>();
  const queue = [...from];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (needed.has(id)) continue;
    needed.add(id);
    queue.push(...k.log[id]!.from);
  }
  const order = [...needed].sort((a, b) => a - b);
  const place = new Map(order.map((id, i) => [id, i]));
  const reasons = order.map((id) => ({ says: sayFact(k.log[id]!.fact), because: k.log[id]!.rule, ...(k.log[id]!.on ? { on: k.log[id]!.on } : {}), from: k.log[id]!.from.map((f) => place.get(f)!) }));
  const uses = [...new Set(reasons.map((r) => r.because))].filter((n) => library.has(n) || n.startsWith("Def."));
  return { ...result, ok: true, uses, reasons, known: k.known().map((x) => x.fact) };
}

/** Checks everything in order. Only what has been shown can be used by what comes after. */
export function checkAll(entries: Entry[]): Checked[] {
  const library = new Map<string, Theorem>();
  return entries.map((e) => {
    const c = check(e, library);
    if (c.ok) library.set(e.name, e);
    return c;
  });
}
