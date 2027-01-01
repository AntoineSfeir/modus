import { createContext, useContext } from "react";
import type { Atom, GraphNode } from "./types";

/** What's known about each thing by name, so that any panel can explain it. */
export const Things = createContext<Map<string, GraphNode>>(new Map());

const pretty = (s: string) => s.replaceAll("_", " ");

/** "postulate 5 accepted yes" reads better without the yes. */
export function sayFact(a: Atom): string {
  return `${a.subject} ${pretty(a.relation)}${a.object === "yes" ? "" : ` ${a.object}`}`;
}

/** The same, using the names people know things by. */
export function useSay(): (a: Atom) => string {
  const things = useContext(Things);
  const known = (n: string) => things.get(n)?.also[0] ?? n;
  return (a) => sayFact({ subject: known(a.subject), relation: a.relation, object: known(a.object) });
}

export function useThing(name: string): GraphNode | undefined {
  return useContext(Things).get(name);
}

/** A thing's familiar name and what it says, if either is known. */
export function About({ name, className = "" }: { name: string; className?: string }) {
  const thing = useThing(name);
  if (!thing || (!thing.statement && thing.also.length === 0)) return null;
  return (
    <span className={`block font-sans text-[11px] leading-snug text-dim ${className}`}>
      {thing.also.length > 0 && <span className="text-muted">{thing.also[0]}{thing.statement && ": "}</span>}
      {thing.statement}
    </span>
  );
}
