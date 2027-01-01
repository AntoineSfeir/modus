/** Reads theorems and proofs written out as text. See corpus/euclid/book-1.proofs. */

import { angle, area, difference, type Fact, length, opposite, RIGHT, type Split, type Theorem } from "./kernel.js";

export type Step =
  | { do: "use"; theorem: string; with: string[]; makes: string[]; line: number }
  | { do: "split"; split: Split | { by: "where"; point: string } | { by: "meet"; at: string[]; point: string }; so: Fact[]; cases: { when: Fact; steps: Step[] }[]; line: number };

export interface Entry extends Theorem {
  /** axiom: Euclid states it. unstated: he uses it without saying so. */
  kind: "axiom" | "unstated" | "theorem";
  says: string;
  steps: Step[];
  /** Who came up with what to draw. */
  by?: string;
  line: number;
}

const letters = (s: string, n: number): string[] => {
  const p = s.replace(/\s/g, "");
  if (!/^[A-Z]+$/.test(p) || p.length !== n) throw new Error(`expected ${n} points, not "${s.trim()}"`);
  return [...p];
};

function side(text: string): string[] {
  return text.split("+").flatMap((t) => {
    const [, many, term] = /^(\d*) ?(.+)$/.exec(t.trim()) ?? [];
    if (!term) throw new Error(`expected a length, an angle or an area, not "${t.trim()}"`);
    if (term === "0" || t.trim() === "0") return [];
    const one = term === "right" ? RIGHT
      : term.startsWith("angle ") ? ((p) => angle(p[0]!, p[1]!, p[2]!))(letters(term.slice(6), 3))
      : term.startsWith("area ") ? ((p) => area(p[0]!, p[1]!, p[2]!))(letters(term.slice(5), 3))
      : ((p) => length(p[0]!, p[1]!))(letters(term, 2));
    return Array.from({ length: Number(many || 1) }, () => one);
  });
}

export function readFact(text: string): Fact {
  const t = text.trim();
  if (t.includes(" or ")) return { kind: "either", of: t.split(" or ").map(readFact) };
  if (t === "absurd") return { kind: "absurd" };
  const word = /^(triangle|line|ray) (.+)$/.exec(t);
  if (word) return { kind: word[1] as "triangle", at: letters(word[2]!, 3) };
  const parallel = /^([A-Z]{2}) is parallel to ([A-Z]{2})$/.exec(t);
  if (parallel) return { kind: "parallel", at: [...parallel[1]!, ...parallel[2]!] };
  const points = /^([A-Z]) (is|is not) ([A-Z])$/.exec(t);
  if (points) return { kind: points[2] === "is" ? "same" : "apart", at: [points[1]!, points[3]!] };
  if (/^[A-Z]-[A-Z]-[A-Z]$/.test(t)) return { kind: "between", at: t.split("-") };
  const sum = /^([^=<>]+)([=<>])([^=<>]+)$/.exec(t);
  if (!sum) throw new Error(`can't read "${t}"`);
  const d = difference(side(sum[1]!), side(sum[3]!));
  return { kind: sum[2] === "=" ? "equal" : "more", sum: sum[2] === "<" ? opposite(d) : d };
}

const facts = (s: string): Fact[] => s.split(",").filter((x) => x.trim()).map(readFact);

function readSplit(text: string): Extract<Step, { do: "split" }>["split"] {
  const where = /^where ([A-Z]) is$/.exec(text);
  if (where) return { by: "where", point: where[1]! };
  const meet = /^whether ([A-Z]{2}) meets ([A-Z]{2}) at ([A-Z])$/.exec(text);
  if (meet) return { by: "meet", at: [...meet[1]!, ...meet[2]!], point: meet[3]! };
  const inLine = /^whether ([A-Z]{3}) is a line$/.exec(text);
  if (inLine) return { by: "line", at: letters(inLine[1]!, 3) as [string, string, string] };
  const which = /^side of (.+)$/.exec(text);
  if (which) return { by: "side", at: letters(which[1]!, 3) as [string, string, string] };
  const order = /^order of (.+)$/.exec(text);
  if (order) return { by: "order", at: letters(order[1]!, 3) as [string, string, string] };
  const [a, b] = text.split(" vs ");
  if (!a || !b) throw new Error(`can't split on "${text}"`);
  if (/^[A-Z]$/.test(a)) return { by: "place", at: [a, letters(b, 1)[0]!] };
  return { by: "size", sum: difference(side(a), side(b)) };
}

export function readProofs(text: string): Entry[] {
  const entries: Entry[] = [];
  /** Where steps go, by how far they are indented. */
  let open: { indent: number; steps: Step[] }[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.replace(/#.*/, "").trimEnd();
    if (!line.trim()) return;
    const indent = line.length - line.trimStart().length;
    const t = line.trim();
    try {
      const head = /^(axiom|unstated|theorem) ([^:]+): (.+)$/.exec(t);
      if (head) {
        if (entries.some((e) => e.name === head[2])) throw new Error(`"${head[2]}" is already there`);
        entries.push({ kind: head[1] as Entry["kind"], name: head[2]!, says: head[3]!, points: [], given: [], makes: [], show: [], steps: [], line: i + 1 });
        open = [];
        return;
      }
      const entry = entries.at(-1);
      if (!entry) throw new Error("expected an axiom or a theorem");
      if (open.length === 0) {
        const part = /^(for|given|make|show|drawn by|proof)\b ?(.*)$/.exec(t);
        if (!part) throw new Error(`can't read "${t}"`);
        const rest = part[2]!;
        if (part[1] === "for") entry.points = rest.split(" ");
        else if (part[1] === "drawn by") entry.by = rest;
        else if (part[1] === "make") entry.makes = rest.split(" ");
        else if (part[1] === "given") entry.given.push(...facts(rest));
        else if (part[1] === "show") entry.show.push(...facts(rest));
        else open = [{ indent, steps: entry.steps }];
        return;
      }
      while (open.length > 1 && indent <= open.at(-1)!.indent) open.pop();
      const steps = open.at(-1)!.steps;
      const when = /^if (.+)$/.exec(t);
      if (when) {
        const split = steps.at(-1);
        if (split?.do !== "split") throw new Error("a case needs a split before it");
        const made = { when: readFact(when[1]!), steps: [] };
        split.cases.push(made);
        open.push({ indent, steps: made.steps });
        return;
      }
      const split = /^split (.+?)(?: so (.+))?$/.exec(t);
      if (split) {
        steps.push({ do: "split", split: readSplit(split[1]!), so: facts(split[2] ?? ""), cases: [], line: i + 1 });
        return;
      }
      const use = /^(?:use |([A-Z ]+) = )(.+?) \(([A-Z ]+)\)$/.exec(t);
      if (!use) throw new Error(`can't read "${t}"`);
      steps.push({ do: "use", theorem: use[2]!, with: use[3]!.split(" "), makes: use[1]?.split(" ") ?? [], line: i + 1 });
    } catch (err) {
      throw new Error(`line ${i + 1}: ${(err as Error).message}`);
    }
  });
  return entries;
}

/** A fact in words close to how they're written in the file. */
export function sayFact(f: Fact): string {
  if (f.kind === "absurd") return "a contradiction";
  if (f.kind === "either") return f.of.map(sayFact).join(" or ");
  if (f.kind === "apart") return `${f.at[0]} is not ${f.at[1]}`;
  if (f.kind === "same") return `${f.at[0]} is ${f.at[1]}`;
  if (f.kind === "between") return f.at.join("-");
  if (f.kind === "parallel") return `${f.at[0]}${f.at[1]} is parallel to ${f.at[2]}${f.at[3]}`;
  if ("at" in f) return `${f.kind} ${f.at.join("")}`;
  const say = (k: string) => {
    const [kind, ...p] = k.split(" ");
    return kind === "s" ? p.join("") : kind === "a" ? `angle ${p[1]}${p[0]}${p[2]}` : kind === "t" ? `area ${p.join("")}` : "right";
  };
  const part = (sign: number) =>
    [...f.sum].filter(([, v]) => v.sign === sign).map(([k, v]) => {
      const n = String(sign < 0 ? v.negative : v);
      return n === "1" ? say(k) : `${n} ${say(k)}`;
    }).join(" + ") || "0";
  return `${part(1)} ${f.kind === "equal" ? "=" : ">"} ${part(-1)}`;
}

function saySplit(s: Extract<Step, { do: "split" }>["split"]): string {
  if (s.by === "where") return `where ${s.point} is`;
  if (s.by === "meet") return `whether ${s.at.slice(0, 2).join("")} meets ${s.at.slice(2).join("")} at ${s.point}`;
  if (s.by === "line") return `whether ${s.at.join("")} is a line`;
  if (s.by === "side") return `side of ${s.at.join("")}`;
  if (s.by === "order") return `order of ${s.at.join("")}`;
  if (s.by === "place") return `${s.at[0]} vs ${s.at[1]}`;
  if (s.by === "either") throw new Error("can't be written down");
  return sayFact({ kind: "equal", sum: s.sum }).replace(" = ", " vs ");
}

/** Steps as they're written in the file. */
export function saySteps(steps: Step[], indent = "  "): string {
  return steps.map((s) => {
    if (s.do === "use") return `${indent}${s.makes.length > 0 ? `${s.makes.join(" ")} =` : "use"} ${s.theorem} (${s.with.join(" ")})\n`;
    const cases = s.cases.map((c) => `${indent}  if ${sayFact(c.when)}\n${saySteps(c.steps, `${indent}    `)}`);
    return `${indent}split ${saySplit(s.split)}${s.so.length > 0 ? ` so ${s.so.map(sayFact).join(", ")}` : ""}\n${cases.join("")}`;
  }).join("");
}

export function sayEntry(e: Entry): string {
  const lines = [`${e.kind} ${e.name}: ${e.says}`, `  for ${e.points.join(" ")}`];
  if (e.given.length > 0) lines.push(`  given ${e.given.map(sayFact).join(", ")}`);
  if (e.makes.length > 0) lines.push(`  make ${e.makes.join(" ")}`);
  lines.push(`  show ${e.show.map(sayFact).join(", ")}`);
  if (e.by) lines.push(`  drawn by ${e.by}`);
  return `${lines.join("\n")}\n${e.kind === "theorem" ? `  proof\n${saySteps(e.steps)}` : ""}`;
}
