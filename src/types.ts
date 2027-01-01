/** Core domain types for modus. */

/**
 * A validity interval. Dates are ISO strings (YYYY-MM-DD); null means
 * unbounded on that side. Compared lexicographically.
 */
export interface Interval {
  from: string | null;
  to: string | null;
}

/** A fact as stored: a triple plus full provenance. */
export interface Fact {
  id: number;
  subject: string;
  relation: string;
  object: string;
  /** Source document path this fact was extracted from. Null for seeded/asserted facts. */
  sourceDoc: string | null;
  /** Verbatim quote from the source that supports this fact. */
  evidenceQuote: string | null;
  /** Character offsets of the quote in the source document. */
  spanStart: number | null;
  spanEnd: number | null;
  /** Extraction confidence in [0, 1]. Asserted facts get 1.0. */
  confidence: number;
  /** Which extractor produced it, e.g. "claude-opus-5-5" or "seed". */
  extractor: string;
  /** When this fact holds in the world. Null = unbounded (always, as far as we know). */
  validFrom: string | null;
  validTo: string | null;
  createdAt: string;
}

/** An atom in a rule: relation(subjectTerm, objectTerm). Terms starting with "?" are variables. */
export interface Atom {
  subject: string;
  relation: string;
  object: string;
}

/** A rule premise: usually just an atom, sometimes its absence or a tally over it. */
export interface Literal extends Atom {
  /** Holds where the atom does NOT. Needs the relation's records to be complete. */
  not?: boolean;
  /** Goes over every distinct object of `subject relation ?`... */
  aggregate?: "count" | "sum" | "min" | "max";
  /** ...for sum/min/max, using the number each object has under this relation... */
  of?: string;
  /** ...and the result goes here. Also holds the result of arithmetic. */
  as?: string;
}

/** A rule: head :- body[0], body[1], ... */
export interface Rule {
  id: number;
  name: string;
  head: Atom;
  body: Literal[];
  /** Rule confidence in [0, 1]; multiplied into proofs that use it. */
  confidence: number;
  /** Where this rule came from: "hand", "mined", or "llm". */
  origin: string;
  /** Archive status: "active" rules are used by the chainer; others are kept for lineage. */
  status: "active" | "archived" | "rejected";
  createdAt: string;
}

/** Variable bindings produced by unification. */
export type Bindings = Record<string, string>;

/** A node in a proof tree: how one goal was established. */
export interface ProofNode {
  /** The goal as proven, with variables substituted. */
  goal: Atom;
  /** Combined confidence of this subtree. */
  confidence: number;
  /** When this subtree's conclusion holds: intersection of its facts' intervals. */
  interval: Interval;
  /** True when this leaf is an abduced assumption, not an established fact. */
  assumed?: boolean;
  /** Either a stored fact... */
  fact?: Fact;
  /** ...or a rule application whose body atoms were themselves proven. */
  rule?: Rule;
  children?: ProofNode[];
  /** ...or a comparison, calculation, count, or absence, described in words. */
  computed?: string;
}

/** One complete answer to a query: final bindings plus the proof that justifies them. */
export interface Answer {
  bindings: Bindings;
  /** The best single proof found (highest confidence). */
  proof: ProofNode;
  /**
   * Probability that at least one proof holds. Evidence shared between proofs
   * is counted once, so only genuinely separate evidence raises confidence.
   */
  confidence: number;
  /** Distinct proofs, ignoring any that merely add premises to another. */
  proofCount: number;
  /** When the answer holds: the intersection of its proof's fact intervals. */
  interval: Interval;
}

/** A set of missing premises that would complete a proof (abduction). */
export interface MissingPremises {
  /** Ground (or near-ground) atoms that, if established, complete a proof. */
  assume: Atom[];
}

/** A functional constraint: `relation(x, y) ∧ relation(x, z) ∧ y ≠ z` is a contradiction. */
export interface Constraint {
  id: number;
  type: "functional";
  relation: string;
  createdAt: string;
}

/** The result of a contradiction sweep. */
export interface SweepResult {
  contradictions: Contradiction[];
  /** Subjects whose search hit a resource limit: conflicts there may be missed. */
  incomplete: { relation: string; subject: string }[];
}

/** One detected inconsistency: two proofs of incompatible facts. */
export interface Contradiction {
  relation: string;
  subject: string;
  objects: string[];
  /** One proof per object. */
  proofs: ProofNode[];
  /** Every clashing pair of proofs, as the documents each side rests on. */
  sources: [string[], string[]][];
}

/** A held-out benchmark question for the evolution loop. */
export interface EvalQuestion {
  id: number;
  goal: Atom;
  /** The exhaustive set of acceptable bindings for the goal's variables. */
  expected: Bindings[];
  /** Ask as of this ISO date; null = at any time. */
  at: string | null;
  /** Evolution sees only "train"; "test" is for reporting what it learned. */
  split: Split;
  /** The question in plain English, for baselines that don't speak goals. */
  question: string | null;
  /** Other names for expected answers: accepted name → name in `expected`. */
  aliases: Record<string, string>;
  /** True answers the documents don't support: neither required nor wrong. */
  acceptable: string[];
  sourceDoc: string | null;
}

export type Split = "train" | "test";

/** What kinds of entity a relation connects. An empty list means "any". */
export interface RelationSignature {
  name: string;
  subject: string[];
  object: string[];
}

/** One event in a rule's history: proposed, validated, activated, rejected, archived. */
export interface LineageEvent {
  ruleId: number;
  ruleName: string;
  parentId: number | null;
  event: string;
  detail: unknown;
  createdAt: string;
}

/** The result of extracting one document. */
export interface ExtractionResult {
  accepted: number;
  rejected: { triple: string; reason: string }[];
}

/** Per-corpus domain config: the fixed relation schema the extractor is constrained to. */
export interface DomainConfig {
  name: string;
  description: string;
  relations: {
    name: string;
    description: string;
    /** Entity types allowed on each side; omit for "any". */
    subject?: string[];
    object?: string[];
    /** Only rules conclude this relation: typed, but never extracted. */
    derived?: boolean;
    /** Everything true of it is recorded or derivable, so silence means "no". */
    complete?: boolean;
  }[];
}

/** How a set of knowledge introduces itself. */
export interface About {
  title: string;
  intro: string;
  /** "layers" draws what rests on what in order; otherwise things float freely. */
  layout?: "layers";
  examples: {
    question: string;
    note?: string;
    /** Something to ask... */
    goal?: string;
    /** ...or a fact to imagine away... */
    imagine?: string;
    /** ...or a thing to look at. */
    look?: string;
  }[];
  /** What was proved about each thing, by name. */
  proofs?: Record<string, CheckedProof[]>;
}

export interface CheckedProof {
  name: string;
  /** axiom: stated in the source. unstated: relied on there without being stated. */
  kind: "axiom" | "unstated" | "theorem";
  says: string;
  note?: string;
  given: string[];
  show: string[];
  /** Who came up with what to draw: "modus", or "a person". */
  drawnBy: string;
  drawing: { text: string; depth: number; kind: "draw" | "use" | "case" }[];
  figure: {
    points: Record<string, [number, number]>;
    lines: { ends: [string, string]; added: boolean }[];
    added: string[];
    impossible: boolean;
  } | null;
  /** The entity is the thing in the graph that it's about, if there is one. */
  uses: { name: string; kind: "axiom" | "unstated" | "theorem"; says: string; entity: string | null }[];
  reasons: { says: string; because: string; from: number[] }[];
}
