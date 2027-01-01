/**
 * Grading, shared by the rule benchmark and the baselines so that everything
 * is held to the same standard.
 */

import type { Bindings, EvalQuestion } from "../types.js";

export interface Grade {
  /** How many expected answers were given. */
  found: number;
  expected: number;
  /** Answers that are neither expected nor listed as acceptable. */
  spurious: number;
}

/** Ignore differences that don't change what is being named: "The Faint" / "faint". */
export function looseName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s*\([^)]*\)$/, "")
    .replace(/,.*$/, "") // "Omaha, Nebraska" → "omaha"
    .replace(/^the\s+/, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * @param resolve  maps a name to its canonical entity (identity if there is no graph)
 */
export function grade(
  q: EvalQuestion,
  answers: Bindings[],
  resolve: (name: string) => string = (n) => n,
): Grade {
  const loose = (name: string) => looseName(resolve(name));
  const canonical = new Map<string, string>();
  for (const [alias, name] of Object.entries(q.aliases)) canonical.set(loose(alias), loose(name));
  for (const exp of q.expected) {
    for (const name of Object.values(exp)) canonical.set(loose(name), loose(name));
  }
  const acceptable = new Set(q.acceptable.map(loose));
  const key = (b: Bindings) =>
    Object.keys(b)
      .sort()
      .map((k) => `${k}=${canonical.get(loose(b[k]!)) ?? loose(b[k]!)}`)
      .join("|");

  const expected = new Set(q.expected.map(key));
  const found = new Set<string>();
  const spurious = new Set<string>();
  for (const answer of answers) {
    const k = key(answer);
    if (expected.has(k)) found.add(k);
    else if (!Object.values(answer).every((v) => acceptable.has(loose(v)))) spurious.add(k);
  }
  return { found: found.size, expected: expected.size, spurious: spurious.size };
}
