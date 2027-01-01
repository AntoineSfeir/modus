import Database from "better-sqlite3";
import type { About,
  Atom,
  Bindings,
  Constraint,
  EvalQuestion,
  Fact,
  LineageEvent,
  RelationSignature,
  Rule,
  Split,
} from "./types.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS entities (
  name       TEXT PRIMARY KEY,
  canonical  TEXT NOT NULL,          -- the entity this name resolves to (itself if canonical)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS facts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  subject        TEXT NOT NULL,
  relation       TEXT NOT NULL,
  object         TEXT NOT NULL,
  source_doc     TEXT,
  evidence_quote TEXT,
  span_start     INTEGER,
  span_end       INTEGER,
  confidence     REAL NOT NULL,
  extractor      TEXT NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(subject, relation, object, source_doc)
);
CREATE INDEX IF NOT EXISTS idx_facts_relation ON facts(relation);
CREATE INDEX IF NOT EXISTS idx_facts_subject  ON facts(subject);

CREATE TABLE IF NOT EXISTS rules (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  head       TEXT NOT NULL,           -- JSON Atom
  body       TEXT NOT NULL,           -- JSON Atom[]
  confidence REAL NOT NULL,
  origin     TEXT NOT NULL,           -- hand | mined | llm
  status     TEXT NOT NULL DEFAULT 'active',  -- active | archived | rejected
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Lineage for the evolution loop (populated from P3 on).
CREATE TABLE IF NOT EXISTS rule_lineage (
  rule_id    INTEGER NOT NULL REFERENCES rules(id),
  parent_id  INTEGER REFERENCES rules(id),
  event      TEXT NOT NULL,           -- proposed | validated | activated | archived | rejected
  detail     TEXT,                    -- JSON: benchmark scores, proposer, graph snapshot
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS eval_questions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  goal       TEXT NOT NULL,           -- JSON Atom with variables
  expected   TEXT NOT NULL,           -- JSON expected bindings
  source_doc TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Sources no longer trusted. Their facts stay stored but are never used.
CREATE TABLE IF NOT EXISTS retractions (
  source_doc TEXT PRIMARY KEY,
  reason     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- What this knowledge is about, for showing to people. One row at most.
CREATE TABLE IF NOT EXISTS about (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  info TEXT NOT NULL                  -- JSON
);

-- Relations with nothing missing, so that no record means "no".
CREATE TABLE IF NOT EXISTS complete_relations (
  relation TEXT PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS relation_types (
  relation TEXT PRIMARY KEY,
  subject  TEXT NOT NULL,             -- JSON string[]; empty = any type
  object   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS constraints (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL,           -- functional
  relation   TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

/** Usable facts: both ends resolved through the alias table, retracted sources left out. */
const SELECT_FACTS = `
SELECT f.*, s.canonical AS canonical_subject, o.canonical AS canonical_object
FROM facts f
LEFT JOIN entities s ON s.name = f.subject
LEFT JOIN entities o ON o.name = f.object
WHERE (f.source_doc IS NULL OR f.source_doc NOT IN (SELECT source_doc FROM retractions))`;

export class Store {
  readonly db: Database.Database;
  /** Compiled statements for the lookups the chainer repeats constantly. */
  private statements = new Map<string, Database.Statement>();

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(SCHEMA);
    this.migrate();
  }

  /** Additive migrations for databases created before a column existed. */
  private migrate(): void {
    const cols = (
      this.db.prepare("PRAGMA table_info(facts)").all() as { name: string }[]
    ).map((c) => c.name);
    if (!cols.includes("valid_from")) {
      this.db.exec("ALTER TABLE facts ADD COLUMN valid_from TEXT");
    }
    if (!cols.includes("valid_to")) {
      this.db.exec("ALTER TABLE facts ADD COLUMN valid_to TEXT");
    }
    const evalCols = (
      this.db.prepare("PRAGMA table_info(eval_questions)").all() as { name: string }[]
    ).map((c) => c.name);
    if (!evalCols.includes("split")) {
      this.db.exec("ALTER TABLE eval_questions ADD COLUMN split TEXT NOT NULL DEFAULT 'train'");
      this.db.exec("ALTER TABLE eval_questions ADD COLUMN grading TEXT NOT NULL DEFAULT '{}'");
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_entities_canonical ON entities(canonical)");
    // Older versions could leave alias chains (a → b → c) and unregistered
    // canonical names; lookups assume neither exists.
    this.db.exec("INSERT OR IGNORE INTO entities (name, canonical) SELECT canonical, canonical FROM entities");
    const flatten = this.db.prepare(
      `UPDATE entities SET canonical = (SELECT c.canonical FROM entities c WHERE c.name = entities.canonical)
       WHERE canonical <> (SELECT c.canonical FROM entities c WHERE c.name = entities.canonical)`,
    );
    for (let i = 0; i < 10 && flatten.run().changes > 0; i++);
  }

  private statement(sql: string): Database.Statement {
    let stmt = this.statements.get(sql);
    if (!stmt) {
      stmt = this.db.prepare(sql);
      this.statements.set(sql, stmt);
    }
    return stmt;
  }

  /** Normalize an entity name and resolve through the alias table. */
  resolveEntity(raw: string): string {
    const name = raw.trim().toLowerCase();
    const row = this.statement("SELECT canonical FROM entities WHERE name = ?")
      .get(name) as { canonical: string } | undefined;
    return row?.canonical ?? name;
  }

  /** Register an entity (idempotent). */
  touchEntity(raw: string): string {
    const name = raw.trim().toLowerCase();
    this.db
      .prepare(
        "INSERT INTO entities (name, canonical) VALUES (?, ?) ON CONFLICT(name) DO NOTHING",
      )
      .run(name, name);
    return name;
  }

  /**
   * Record that `alias` refers to the same entity as `canonical`. Facts keep
   * the name they were extracted with; aliases are applied on read, so this
   * covers facts stored before and after the alias alike.
   */
  addAlias(alias: string, canonical: string): void {
    const a = alias.trim().toLowerCase();
    const c = this.resolveEntity(canonical);
    this.touchEntity(c);
    // Names already merged into `alias` move with it.
    this.db.prepare("UPDATE entities SET canonical = ? WHERE canonical = ?").run(c, a);
    this.db
      .prepare(
        "INSERT INTO entities (name, canonical) VALUES (?, ?) " +
          "ON CONFLICT(name) DO UPDATE SET canonical = excluded.canonical",
      )
      .run(a, c);
  }

  /** Other names for things: alias → canonical name. */
  aliases(): [alias: string, canonical: string][] {
    return (
      this.db.prepare("SELECT name, canonical FROM entities WHERE name <> canonical ORDER BY name").all() as { name: string; canonical: string }[]
    ).map((r) => [r.name, r.canonical]);
  }

  setAbout(info: About): void {
    this.db.prepare("INSERT INTO about (id, info) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET info = excluded.info").run(JSON.stringify(info));
  }

  about(): About | null {
    const row = this.db.prepare("SELECT info FROM about WHERE id = 1").get() as { info: string } | undefined;
    return row ? (JSON.parse(row.info) as About) : null;
  }

  insertFact(f: Omit<Fact, "id" | "createdAt">): number {
    const subject = this.touchEntity(f.subject);
    const object = this.touchEntity(f.object);
    const row = this.db
      .prepare(
        `INSERT INTO facts (subject, relation, object, source_doc, evidence_quote, span_start, span_end, confidence, extractor, valid_from, valid_to)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(subject, relation, object, source_doc) DO UPDATE SET
           confidence = MAX(confidence, excluded.confidence),
           valid_from = excluded.valid_from,
           valid_to = excluded.valid_to
         RETURNING id`,
      )
      .get(
        subject,
        f.relation,
        object,
        f.sourceDoc,
        f.evidenceQuote,
        f.spanStart,
        f.spanEnd,
        f.confidence,
        f.extractor,
        f.validFrom,
        f.validTo,
      ) as { id: number };
    return row.id;
  }

  addConstraint(relation: string, type: Constraint["type"] = "functional"): void {
    this.db
      .prepare(
        "INSERT INTO constraints (type, relation) VALUES (?, ?) ON CONFLICT(relation) DO NOTHING",
      )
      .run(type, relation);
  }

  constraints(): Constraint[] {
    return this.db.prepare("SELECT * FROM constraints ORDER BY id").all() as Constraint[];
  }

  /** Fetch facts matching a goal pattern; "?"-prefixed terms match anything. */
  matchFacts(goal: Atom): Fact[] {
    const where: string[] = [];
    const params: string[] = [];
    if (!goal.subject.startsWith("?")) {
      where.push("f.subject IN (SELECT name FROM entities WHERE canonical = ?)");
      params.push(this.resolveEntity(goal.subject));
    }
    if (!goal.relation.startsWith("?")) {
      where.push("f.relation = ?");
      params.push(goal.relation);
    }
    if (!goal.object.startsWith("?")) {
      where.push("f.object IN (SELECT name FROM entities WHERE canonical = ?)");
      params.push(this.resolveEntity(goal.object));
    }
    const sql =
      SELECT_FACTS + where.map((w) => ` AND ${w}`).join("") + " ORDER BY f.id";
    return (this.statement(sql).all(...params) as FactRow[]).map(rowToFact);
  }

  insertRule(r: Omit<Rule, "id" | "createdAt">): number {
    const row = this.db
      .prepare(
        `INSERT INTO rules (name, head, body, confidence, origin, status)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           head = excluded.head, body = excluded.body,
           confidence = excluded.confidence, origin = excluded.origin,
           status = excluded.status
         RETURNING id`,
      )
      .get(
        r.name,
        JSON.stringify(r.head),
        JSON.stringify(r.body),
        r.confidence,
        r.origin,
        r.status,
      ) as { id: number };
    return row.id;
  }

  activeRules(): Rule[] {
    return (
      this.db
        .prepare("SELECT * FROM rules WHERE status = 'active'")
        .all() as RuleRow[]
    ).map(rowToRule);
  }

  allRules(): Rule[] {
    return (
      this.db.prepare("SELECT * FROM rules ORDER BY id").all() as RuleRow[]
    ).map(rowToRule);
  }

  setRuleStatus(id: number, status: Rule["status"]): void {
    this.db.prepare("UPDATE rules SET status = ? WHERE id = ?").run(status, id);
  }

  recordLineage(
    ruleId: number,
    event: string,
    detail?: unknown,
    parentId?: number,
  ): void {
    this.db
      .prepare(
        "INSERT INTO rule_lineage (rule_id, parent_id, event, detail) VALUES (?, ?, ?, ?)",
      )
      .run(ruleId, parentId ?? null, event, detail === undefined ? null : JSON.stringify(detail));
  }

  lineage(): LineageEvent[] {
    return (
      this.db
        .prepare(
          `SELECT l.rule_id, r.name AS rule_name, l.parent_id, l.event, l.detail, l.created_at
           FROM rule_lineage l JOIN rules r ON r.id = l.rule_id ORDER BY l.rowid`,
        )
        .all() as Array<{
        rule_id: number;
        rule_name: string;
        parent_id: number | null;
        event: string;
        detail: string | null;
        created_at: string;
      }>
    ).map((r) => ({
      ruleId: r.rule_id,
      ruleName: r.rule_name,
      parentId: r.parent_id,
      event: r.event,
      detail: r.detail === null ? null : (JSON.parse(r.detail) as unknown),
      createdAt: r.created_at,
    }));
  }

  insertEvalQuestion(
    goal: Atom,
    expected: Bindings[],
    opts: Partial<Pick<EvalQuestion, "at" | "split" | "question" | "aliases" | "acceptable">> = {},
  ): number {
    const { at = null, split = "train", question = null, aliases = {}, acceptable = [] } = opts;
    const res = this.db
      .prepare("INSERT INTO eval_questions (goal, expected, split, grading) VALUES (?, ?, ?, ?)")
      .run(
        JSON.stringify(goal),
        JSON.stringify(expected),
        split,
        JSON.stringify({ at, question, aliases, acceptable }),
      );
    return Number(res.lastInsertRowid);
  }

  evalQuestions(split?: Split): EvalQuestion[] {
    const all = (
      this.db.prepare("SELECT * FROM eval_questions ORDER BY id").all() as Array<{
        id: number;
        goal: string;
        expected: string;
        split: Split;
        grading: string;
        source_doc: string | null;
      }>
    ).map((r) => {
      const grading = JSON.parse(r.grading) as Partial<EvalQuestion>;
      return {
        id: r.id,
        goal: JSON.parse(r.goal) as Atom,
        expected: JSON.parse(r.expected) as Bindings[],
        at: grading.at ?? null,
        split: r.split,
        question: grading.question ?? null,
        aliases: grading.aliases ?? {},
        acceptable: grading.acceptable ?? [],
        sourceDoc: r.source_doc,
      };
    });
    return split ? all.filter((q) => q.split === split) : all;
  }

  /** Stop using everything a source said. Returns how many facts that removes. */
  retractSource(doc: string, reason: string | null = null): number {
    const { n } = this.db
      .prepare("SELECT COUNT(*) AS n FROM facts WHERE source_doc = ?")
      .get(doc) as { n: number };
    this.db
      .prepare(
        "INSERT INTO retractions (source_doc, reason) VALUES (?, ?) " +
          "ON CONFLICT(source_doc) DO UPDATE SET reason = excluded.reason",
      )
      .run(doc, reason);
    return n;
  }

  /** Trust a retracted source again. Returns whether it had been retracted. */
  restoreSource(doc: string): boolean {
    return this.db.prepare("DELETE FROM retractions WHERE source_doc = ?").run(doc).changes > 0;
  }

  retractions(): { sourceDoc: string; reason: string | null; createdAt: string }[] {
    return (
      this.db.prepare("SELECT * FROM retractions ORDER BY source_doc").all() as Array<{
        source_doc: string;
        reason: string | null;
        created_at: string;
      }>
    ).map((r) => ({ sourceDoc: r.source_doc, reason: r.reason, createdAt: r.created_at }));
  }

  /** Everywhere facts came from, including sources that have been undone. */
  sources(): { source: string; facts: number; extractors: string[]; about: string | null; retracted: boolean }[] {
    return (
      this.db
        .prepare(
          "SELECT source_doc AS source, COUNT(*) AS facts, GROUP_CONCAT(DISTINCT extractor) AS extractors, " +
            "CASE WHEN COUNT(DISTINCT subject) = 1 THEN MIN(subject) END AS about, " +
            "source_doc IN (SELECT source_doc FROM retractions) AS retracted " +
            "FROM facts WHERE source_doc IS NOT NULL GROUP BY source_doc ORDER BY source_doc",
        )
        .all() as { source: string; facts: number; extractors: string; about: string | null; retracted: number }[]
    ).map((r) => ({ ...r, extractors: r.extractors.split(","), retracted: r.retracted === 1 }));
  }

  hasSource(doc: string): boolean {
    return this.db.prepare("SELECT 1 FROM facts WHERE source_doc = ? LIMIT 1").get(doc) !== undefined;
  }

  setRelationTypes(sig: RelationSignature): void {
    this.db
      .prepare(
        "INSERT INTO relation_types (relation, subject, object) VALUES (?, ?, ?) " +
          "ON CONFLICT(relation) DO UPDATE SET subject = excluded.subject, object = excluded.object",
      )
      .run(sig.name, JSON.stringify(sig.subject), JSON.stringify(sig.object));
  }

  setComplete(relation: string, complete = true): void {
    this.db
      .prepare(
        complete
          ? "INSERT OR IGNORE INTO complete_relations (relation) VALUES (?)"
          : "DELETE FROM complete_relations WHERE relation = ?",
      )
      .run(relation);
  }

  /** Declared complete, and no retracted source has left a hole in it. */
  isComplete(relation: string): boolean {
    return (
      this.db.prepare("SELECT 1 FROM complete_relations WHERE relation = ?").get(relation) !== undefined &&
      this.db
        .prepare(
          "SELECT 1 FROM facts WHERE relation = ? AND source_doc IN (SELECT source_doc FROM retractions) LIMIT 1",
        )
        .get(relation) === undefined
    );
  }

  /** Changes whenever the contents might have. */
  version(): string {
    const { n } = this.db.prepare("SELECT total_changes() AS n").get() as { n: number };
    return `${n}:${this.db.pragma("data_version", { simple: true })}`;
  }

  relationTypes(): RelationSignature[] {
    return (
      this.db.prepare("SELECT * FROM relation_types ORDER BY relation").all() as Array<{
        relation: string;
        subject: string;
        object: string;
      }>
    ).map((r) => ({
      name: r.relation,
      subject: JSON.parse(r.subject) as string[],
      object: JSON.parse(r.object) as string[],
    }));
  }

  clearEvalQuestions(): void {
    this.db.prepare("DELETE FROM eval_questions").run();
  }

  factCount(): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM (${SELECT_FACTS})`).get() as {
      n: number;
    };
    return row.n;
  }

  allFacts(): Fact[] {
    return (
      this.db.prepare(`${SELECT_FACTS} ORDER BY f.id`).all() as FactRow[]
    ).map(rowToFact);
  }

  close(): void {
    this.db.close();
  }
}

interface FactRow {
  id: number;
  canonical_subject: string | null;
  canonical_object: string | null;
  subject: string;
  relation: string;
  object: string;
  source_doc: string | null;
  evidence_quote: string | null;
  span_start: number | null;
  span_end: number | null;
  confidence: number;
  extractor: string;
  valid_from: string | null;
  valid_to: string | null;
  created_at: string;
}

interface RuleRow {
  id: number;
  name: string;
  head: string;
  body: string;
  confidence: number;
  origin: string;
  status: string;
  created_at: string;
}

function rowToFact(r: FactRow): Fact {
  return {
    id: r.id,
    subject: r.canonical_subject ?? r.subject,
    relation: r.relation,
    object: r.canonical_object ?? r.object,
    sourceDoc: r.source_doc,
    evidenceQuote: r.evidence_quote,
    spanStart: r.span_start,
    spanEnd: r.span_end,
    confidence: r.confidence,
    extractor: r.extractor,
    validFrom: r.valid_from,
    validTo: r.valid_to,
    createdAt: r.created_at,
  };
}

function rowToRule(r: RuleRow): Rule {
  return {
    id: r.id,
    name: r.name,
    head: JSON.parse(r.head) as Rule["head"],
    body: JSON.parse(r.body) as Rule["body"],
    confidence: r.confidence,
    origin: r.origin,
    status: r.status as Rule["status"],
    createdAt: r.created_at,
  };
}
