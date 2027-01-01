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
