/**
 * Reads statements and proofs that cite each other, as in Euclid's Elements:
 *
 *   ## Proposition 47
 *
 *   In right-angled triangles the square on the side …
 *   For let there be described on BC the square BDEC; [I. 46] …
 *
 * What a proof relies on is taken from its citations alone. Nothing here
 * judges whether the proof is right.
 */

import type { Sensed, SensedFact } from "./ifc.js";

const KINDS: Record<string, string> = {
  definition: "definition",
  postulate: "postulate",
  "common notion": "notion",
  proposition: "proposition",
};
const CITATION = /^(?:(I)|(Post)|(C\. ?N)|(Def))\.\s*(\d+)$/;
const MAX_QUOTE = 240;

function cited(text: string): string | null {
  const m = CITATION.exec(text.trim());
  if (!m) return null;
  return `${m[1] ? "proposition" : m[2] ? "postulate" : m[3] ? "common notion" : "definition"} ${m[5]}`;
}

export function senseElements(text: string): Sensed {
  const facts: SensedFact[] = [];
  const gaps: string[] = [];
  const heads = [...text.matchAll(/^## (.+?) (\d+)[ \t]*$/gm)];
  const names = new Set(heads.map((h) => `${h[1]} ${h[2]}`.toLowerCase()));
  for (const [n, head] of heads.entries()) {
    const kind = KINDS[head[1]!.toLowerCase()];
    const name = `${head[1]} ${head[2]}`.toLowerCase();
    if (!kind) {
      gaps.push(`${name}: not a kind of statement modus knows`);
      continue;
    }
    const start = head.index + head[0].length;
    const body = text.slice(start, heads[n + 1]?.index ?? text.length);
    // The statement is the first line, past any "let the following be granted:".
    const first = [...body.matchAll(/^\S.*$/gm)].find((l) => !l[0].endsWith(":"));
    if (!first) {
      gaps.push(`${name}: says nothing`);
      continue;
    }
    const statement = { quote: first[0].trimEnd(), at: start + first.index };
    facts.push({ subject: name, relation: "type", object: kind, ...statement });
    if (kind !== "proposition") {
      facts.push({ subject: name, relation: "accepted", object: "yes", ...statement });
      continue;
    }

    const seen = new Set<string>();
    for (const bracket of body.matchAll(/\[([^\]]*)\]/g)) {
      for (const part of bracket[1]!.split(/[,;]|\band\b/)) {
        const target = cited(part);
        if (!target) {
          if (/^\s*(I|Post|C\. ?N|Def)\./.test(part)) gaps.push(`${name}: can't tell what "${part.trim()}" cites`);
          continue; // Otherwise an aside by the translator, not a citation.
        }
        if (!names.has(target)) gaps.push(`${name} cites ${target}, which isn't here`);
        else if (target === name) gaps.push(`${name} cites itself`);
        else if (!seen.has(target)) {
          seen.add(target);
          // Quote the step the citation belongs to: back to the last sentence or citation.
          const end = bracket.index + bracket[0].length;
          const before = body.slice(0, bracket.index);
          // Further back if that leaves nothing but the citation.
          let from = before.length;
          do from = Math.max(before.lastIndexOf("\n", from - 1), before.lastIndexOf(". ", from - 1), before.lastIndexOf("]", from - 1));
          while (from > 0 && before.slice(from + 1).replace(/\[[^\]]*\]/g, "").trim().length < 20);
          from = Math.max(from, 0) + 1;
          if (end - from > MAX_QUOTE) from = body.indexOf(" ", end - MAX_QUOTE) + 1;
          const lead = /^[\s,;:.]*/.exec(body.slice(from, end))![0].length;
          facts.push({ subject: name, relation: "cites", object: target, quote: body.slice(from + lead, end), at: start + from + lead });
        }
      }
    }
    if (seen.size === 0) gaps.push(`${name}: cites nothing, so what it relies on isn't known`);
  }
  return { facts, gaps };
}
