/** Mirrors of the server's wire types. */

export interface Interval {
  from: string | null;
  to: string | null;
}

export interface Fact {
  id: number;
  subject: string;
  relation: string;
  object: string;
  sourceDoc: string | null;
  evidenceQuote: string | null;
  spanStart: number | null;
  spanEnd: number | null;
  confidence: number;
  extractor: string;
  validFrom: string | null;
  validTo: string | null;
  createdAt: string;
}

export interface Atom {
  subject: string;
  relation: string;
  object: string;
}

export interface Literal extends Atom {
  not?: boolean;
  aggregate?: string;
  of?: string;
  as?: string;
}

export interface Rule {
  id: number;
  name: string;
  head: Atom;
  body: Literal[];
  confidence: number;
  origin: string;
  status: string;
  createdAt: string;
}

export interface ProofNode {
  goal: Atom;
  confidence: number;
  interval: Interval;
  assumed?: boolean;
  fact?: Fact;
  rule?: Rule;
  children?: ProofNode[];
  /** A comparison, calculation, count, or absence, described in words. */
  computed?: string;
}

export interface Answer {
  bindings: Record<string, string>;
  proof: ProofNode;
  confidence: number;
  proofCount: number;
  interval: Interval;
}

export interface MissingPremises {
  assume: Atom[];
}

export interface GraphNode {
  id: string;
  degree: number;
  /** Other names it goes by. */
  also: string[];
  /** What it says or is, in its source's words. */
  statement: string | null;
}

export interface Example {
  question: string;
  note?: string;
  goal?: string;
  /** A fact to imagine away instead of a question to ask. */
  imagine?: string;
  /** A thing to look at. */
  look?: string;
}

/** How this set of knowledge introduces itself. */
export interface Collection {
  title: string;
  intro: string;
  layout?: "layers";
  examples: Example[];
  proofs?: Record<string, CheckedProof[]>;
}

export interface Figure {
  points: Record<string, [number, number]>;
  lines: { ends: [string, string]; added: boolean }[];
  added: string[];
  impossible: boolean;
}

export interface CheckedProof {
  name: string;
  kind: "axiom" | "unstated" | "theorem";
  says: string;
  note?: string;
  given: string[];
  show: string[];
  drawnBy: string;
  drawing: { text: string; depth: number; kind: "draw" | "use" | "case" }[];
  figure: Figure | null;
  uses: { name: string; kind: "axiom" | "unstated" | "theorem"; says: string; entity: string | null }[];
  reasons: { says: string; because: string; from: number[] }[];
}

export interface GraphLink {
  source: string;
  target: string;
  relation: string;
  factId: number;
  confidence: number;
  sourceDoc: string | null;
  evidenceQuote: string | null;
  spanStart: number | null;
  spanEnd: number | null;
  validFrom: string | null;
  validTo: string | null;
}

export interface Contradiction {
  relation: string;
  subject: string;
  objects: string[];
  proofs: ProofNode[];
  sources: [string[], string[]][];
}

export interface SweepReport {
  constraints: number;
  contradictions: Contradiction[];
  /** Subjects whose search hit a limit: conflicts there may be missed. */
  incomplete: { relation: string; subject: string }[];
}

export interface GraphPayload {
  nodes: GraphNode[];
  links: GraphLink[];
}

export interface LineageEvent {
  ruleId: number;
  ruleName: string;
  parentId: number | null;
  event: string;
  detail: unknown;
  createdAt: string;
}

/** What the SourceViewer shows: a doc plus the span to highlight. */
export interface DocFocus {
  path: string;
  start: number;
  end: number;
}

// ── Looking things up ───────────────────────────────────────────────────────

export interface Need {
  subject: string;
  relation: string;
}

/** What would be asked first, with and without web pages. */
export interface Needs {
  wikidata: Need[];
  web: Need[];
  /** False when there's no key for the model that reads pages. */
  canRead: boolean;
}

export interface LookupStep {
  need: Need;
  result:
    | { kind: "found"; entity: string; facts: { object: string; source: string; quote: string; extractor: string }[] }
    | { kind: "ambiguous"; choices: { id: string; description: string }[] }
    | { kind: "nothing"; why: string };
}

/** What actually went out. */
export interface Sent {
  wikidata: string[];
  wikipedia: string[];
  rejected: string[];
  usage: { input: number; output: number; pages: number };
}

export type LearnLine =
  | { type: "looking"; need: Need }
  | ({ type: "step" } & LookupStep)
  | { type: "done"; proved: boolean; steps: number; unfinished: boolean; sent: Sent }
  | { type: "error"; error: string; sent: Sent };

// ── What if ─────────────────────────────────────────────────────────────────

export type Change = { remove: Atom } | { source: string };

export interface Impact {
  lost: (Atom & { confidence: number })[];
  gained: (Atom & { confidence: number })[];
  weakened: (Atom & { before: number; after: number })[];
  incomplete: boolean;
}

export interface SourceInfo {
  source: string;
  facts: number;
  extractors: string[];
  /** What its facts are about, if they're all about one thing. */
  about: string | null;
  retracted: boolean;
}
