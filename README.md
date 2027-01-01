# modus

A reasoning system where **facts trace to sources** and **rules trace to the evidence that earned them**.

> *modus ponens* — "if P then Q; P; therefore Q" — the oldest inference rule in logic, and the one this engine applies, step by checkable step, until a question is proven or honestly isn't.

modus answers multi-hop questions over your documents and proves every step. It never guesses: a question either comes back with a complete proof chain — bottoming out in verbatim quotes from your sources — or it comes back with "no proof found."

![A proved answer: the proof path lit in the knowledge graph, with the full evidence chain on the left](docs/screenshot-proof.png)

## How it works

1. **Extraction (LLM, constrained).** An LLM reads documents and fills in `(subject, relation, object)` triples against a fixed relation schema. It cannot invent relation types, and every triple must carry a verbatim supporting quote. Any triple whose quote can't be located in the source document is rejected — hallucinated evidence never enters the graph.
2. **Storage (SQLite).** Facts with full provenance (source doc, character span, confidence, extractor), entities with an alias table, rules with lineage.
3. **Reasoning (deterministic, frozen).** A backward-chaining inference engine proves queries against facts + Horn rules, producing proof trees with confidence propagated along every path. No LLM is involved at query time. This kernel never changes.
4. **Evolution (the Darwin Gödel Machine pattern, applied to knowledge instead of code).** Candidate rules are *proposed* — by a deterministic pattern miner, or by an LLM that sees fact shapes but never the eval answers — then *scored empirically* against a set of training questions. Questions marked `"split": "test"` are never shown to evolution, so they can measure whether the rules generalize. By default a candidate is accepted only if it strictly increases correct answers without adding wrong ones; one winner is activated per generation and everything rescored, so later generations build on earlier discoveries. Every decision is recorded in rule lineage: facts trace to sources, rules trace to the evidence that earned them.

```
$ npx tsx src/cli.ts evolve     # fresh graph, zero rules, 2/8 eval questions provable
gen 1: scored 7 candidates · accepted signed_to<-signed_to~acquired → 4/8 correct
gen 2: scored 9 candidates · accepted based_in<-signed_to+based_in → 6/8 correct
gen 3: scored 12 candidates · accepted performed_in<-performs_at+located_in → 7/8 correct
gen 4: scored 14 candidates · accepted performed_in<-member_of+performed_in → 8/8 correct
evolution (train): 2/8 → 8/8 correct, 0 spurious
```

The sample's questions are all training questions, so 8/8 shows the rules fit, not that they generalize.

Note gen 4: it uses `performed_in` in a rule body — a relation that only became derivable when gen 3's rule was accepted. The system bootstraps on its own discoveries.

## Does it work on real documents?

On 39 held-out multi-hop questions over 42 Wikipedia excerpts, modus finds 57 of 57 expected answers, the same as an LLM given all the documents, with a quoted proof for each. Its first attempt found 7. The [full write-up](corpus/labels/README.md) covers both, and what the test can't show.

On a second test, over 466 news items from an invented world with the success criteria fixed in advance, modus and two LLM baselines all scored 63 of 63. So far modus **matches** an LLM that has the documents and has not beaten one; what it adds is a checkable proof. [Details](corpus/invented/README.md).

A third test planted false reports and withdrew sources. All three systems again got everything right: 27 of 27 contradictions and 80 of 80 questions after the retraction. The measured difference is the cost of change: modus undid 45 sources in under a second with no model calls, while the LLMs reread everything. [Details](corpus/conflicts/README.md).

## Knowledge that isn't language

modus reads some sources directly, with no language model. From an architect's building model it works out how rooms connect and proves which have a way out, counts exits, and shows what blocking a door would do. On two real buildings its exit counts match an independent program for all 290 rooms. It concludes "there is no way out" only where the records are declared complete, and says "can't tell" next to a gap. [Details](corpus/buildings/README.md).

Tables work too: `sense file.csv` or `sense file.md`. For PDFs, convert them to markdown first, for example with [mdgest](https://mdgest.dev), which runs entirely in your browser. Prose still needs `ingest`, which uses a language model.

## Learning from examples

Shown rooms that are and aren't something, modus works out the rule, and can then prove it of rooms it hasn't seen. On 12 hidden rules about a real clinic it classified 98.5% of unseen rooms correctly, where always guessing the commoner answer gets 64.4%. [Details and limits](corpus/buildings/README.md#learning-a-concept-from-examples).

## Looking up what it doesn't know

When a proof is missing a fact, `learn` works out which one, looks up just that in Wikidata, stores it with a link, and tries again. Starting from no facts at all:

```
$ npx tsx src/cli.ts load-rules corpus/world/world.rules
$ npx tsx src/cli.ts learn "radiohead home_capital ?x"
  looked up: radiohead formed_in?  →  Abingdon-on-Thames
  looked up: abingdon-on-thames country?  →  United Kingdom
  looked up: united kingdom capital?  →  London
Answer: ?x = london  (confidence 0.51)
```

No language model is involved, and a name that could mean several things is never guessed. It only goes online when you run `learn`, and it sends the names it looks up to Wikidata.

With `--web`, a fact Wikidata doesn't have is looked up on Wikipedia, or on a page you choose with `--page <url>`:

```
$ npx tsx src/cli.ts learn "minimoog made_in_city ?t" --web
  looked up: minimoog made_by?  →  Moog Music   (en.wikipedia.org)
  looked up: moog music headquarters_in?  →  Asheville   (www.wikidata.org)
```

This step does use a language model, but only to read. It gets one page and one question, and its answer is kept only if the sentence it quotes is really on the page and contains the answer. The rules still do the reasoning. It needs `ANTHROPIC_API_KEY` in `.env` (or the environment), and sends the page and the question to Claude. Only the parts of the page likely to hold the answer are sent, which costs about 1 cent a page with the default model, chosen by [a small test](corpus/reading/README.md).

If a name could mean several things, nothing is read until you say which:

```
$ npx tsx src/cli.ts learn "genesis formed_in_year ?x" --web
  "genesis" could mean several things, so nothing was stored. Say which with --is:
    --is "genesis=https://en.wikipedia.org/wiki/Genesis_(band)"   English rock band
```

- **It can miss namesakes.** The list comes from Wikipedia's search, so it may be incomplete. If one article owns the plain name, that one is read first, and the others are offered only if it doesn't have the answer.
- **A real quote may not quite say it.** Asked who SQLite was `written_by`, it once accepted a page calling Richard Hipp the "lead developer".

`retract <url>` undoes everything learned from a page.

## Quick start

```bash
npm install
npm test          # offline smoke test, no API needed
```

### The UI

```bash
export MODUS_DB=euclid.db       # a new database, so nothing gets mixed
npx tsx src/cli.ts demo         # Euclid's Elements, Book I
npm run server                  # API on :4321
npm run ui                      # in another terminal: http://localhost:5173
```

The demo is [Euclid's proofs](corpus/euclid/README.md), from the axioms to the
Pythagorean theorem. Ask what would happen if the parallel postulate were false
and watch which 19 theorems fall. Green rings mark the ones modus has
[proved for itself](corpus/euclid/README.md#checking-the-proofs).

When a question has no proof, the app shows what it would ask and offers to look
it up, in Wikidata for free, or by reading web pages with Claude (this needs
`ANTHROPIC_API_KEY` in `.env`). Nothing is sent until you press a button, and
when a name could mean several things you pick the right one. **What if this
weren't true?** under any fact shows which conclusions rest on it, and
**sources** lists everything facts came from, where you can stop using one and
restore it later. The server answers only to this app on your own computer.

The app is a graph of the knowledge base, an
ask panel, and a proof-tree inspector. Select an answer and the proof's entities
and edges light up in the graph; click any cited quote and the source document
opens with the exact passage highlighted. Click any entity for everything the
graph knows about it (each fact with its quote, one click from its source);
click any edge to jump straight to the sentence that earned it. The **as of…**
control replays a question at a past date — only facts valid on that day may
enter a proof. The header's consistency chip sweeps every functional constraint
against the full deductive closure and opens the contradiction report, each
conflict carrying the complete proof of both sides. Entity names use underscores
in expert mode (`pythagorean_theorem rests_on parallel_postulate`); relations keep theirs.

![The entity inspector: every fact touching an entity, with its evidence](docs/screenshot-entity.png)

Try the reasoning engine on the bundled sample corpus (fictional music-scene documents):

```bash
# load the hand-written rules
npx tsx src/cli.ts load-rules corpus/sample/rules.json

# extract facts from the sample docs (needs Claude API credentials:
# `ant auth login`, or set ANTHROPIC_API_KEY)
npx tsx src/cli.ts ingest corpus/sample/domain.json corpus/sample/*.md

# ask a multi-hop question
npx tsx src/cli.ts ask "velvet_antenna based_in ?city"
```

A 3-hop answer looks like this:

```
Answer: ?city = new orleans  (confidence 0.57)
  ✓ velvet antenna based_in new orleans  [0.57]  ← rule artist_scene_city
    ✓ velvet antenna signed_to meridian audio group  [0.81]  ← rule roster_follows_acquisition
      ✓ velvet antenna signed_to copper wire records  [0.90]  ← scene-report.md — "Velvet Antenna is signed to Copper Wire Records"
      ✓ meridian audio group acquired copper wire records  [1.00]  ← scene-report.md — "Meridian Audio Group acquired Copper Wire Records in March"
    ✓ meridian audio group based_in new orleans  [1.00]  ← scene-report.md — "Meridian Audio Group is based in New Orleans"
```

Every line is a claim, every leaf is a quote you can check.

## CLI

| Command | What it does |
|---|---|
| `ingest <domain.json> <doc> [...]` | Extract triples from documents, verify evidence quotes, store with provenance |
| `load-schema <domain.json>` | Load what kinds of entity each relation connects (`ingest` and `seed-demo` do this too) |
| `load-rules <rules.json>` | Load or update inference rules |
| `ask "<s> <r> <o>" [--at YYYY-MM-DD]` | Prove a goal; `?terms` are variables; `--at` restricts to facts valid on that date. When nothing is provable, abduction names the smallest missing premises that would complete a proof |
| `check` | Contradiction sweep: derive everything, flag functional-constraint violations with both proofs, and entities used as two kinds of thing |
| `load-constraints <constraints.json>` | Declare functional relations ("one object per subject at a time") |
| `facts` | List stored facts with source spans |
| `alias <name> <canonical>` | Merge two names for the same entity, including in facts already stored |
| `load-evals <evals.json>` | Load eval questions; each may set `split` to `train` (the default, evolution's fitness function) or `test` (held out) |
| `eval [--split train\|test]` | Score the active rules against the eval questions |
| `evolve [--llm] [--gate strict\|balanced]` | Propose candidate rules, keep only what helps, record lineage. `strict` allows no unexpected answers; `balanced` maximizes F1, for answer keys that aren't complete |
| `import-triples <domain.json> <triples.json>` | Verify and store triples extracted elsewhere |
| `baseline closed\|open --out <answers.json>` | Ask an LLM the same questions, from memory or with the documents |
| `compare [answers.json ...] [--split test]` | Score modus and baselines side by side |
| `lineage` | Every rule's history: proposed → validated → activated (or rejected, with scores) |
| `discover [file] [out]` | [Come up with proofs](corpus/euclid/README.md#coming-up-with-the-drawing), given only the theorems |
| `prove [theorem] [file]` | Check [proofs](corpus/euclid/README.md#checking-the-proofs), and show every reason for one |
| `demo [folder]` | Load Euclid, or another folder with an `about.json`, into an empty database |
| `seed-demo` | Offline demo facts with verified source spans |
| `stats` | Fact/rule counts |

Database path defaults to `./modus.db` (override with `MODUS_DB`). Extraction model defaults to `claude-opus-5-5` (override with `MODUS_MODEL`).

## Design principles

- **The kernel is boring on purpose.** The chainer has no heuristics and no network access. Given the same facts and rules it always produces the same proofs.
- **The LLM proposes; the graph disposes.** Language models fill in schema-constrained tuples and (later) suggest rules. They never assert truth directly.
- **"I don't know" is a feature.** No proof means no answer — not a confident guess.
- **Confidence is honest.** Extraction confidence and rule confidence multiply along proof paths, so a shaky 3-hop answer *says* it's shaky. Several proofs of the same answer combine into the probability that at least one holds, counting any fact or rule application they share only once. Separate evidence raises confidence; the same evidence reached by two routes doesn't.
- **"Didn't find" is not "doesn't exist".** Search is bounded (8 rule steps deep, with a work budget per query). When a query or the contradiction sweep hits its budget, it says the result is incomplete rather than reporting a clean bill of health.
- **Types narrow suggestions, not truth.** Relations can declare what they connect (`signed_to`: artist → label). That rules out nonsensical candidate rules and missing-premise hints, but never proves or blocks an answer.
- **Facts live in time.** Every fact can carry a validity interval; a proof is only valid where its premises' intervals overlap, and `--at` asks what was provable on a given date.
- **Events are entities.** An n-ary happening (who played, where, when) becomes an event node with binary role edges (`headlined`, `held_at`, `held_on`) — the kernel stays binary, the structure stays queryable.
- **Failure is informative.** When no proof exists, abduction reports the smallest set of missing premises that would complete one — "I don't know, but here is exactly what would change that."

## Roadmap

- [x] P0/P1 — extraction with span verification, provenance store, backward chainer with proof trees
- [x] P2 — React UI: graph explorer, proof-tree inspector with source highlighting
- [x] P3 — evolution loop: mined + LLM-proposed rules scored against held-out evals, lineage, generational bootstrapping
- [x] P3.6 — reasoning upgrades: temporal validity intervals + as-of queries, event reification, functional constraints + contradiction sweep, corroboration, closure-based candidate pruning, abduction
- [ ] P3.5 — rule genealogy view in the UI; eval-question auto-generation from fresh documents
- [ ] P4 — local extraction lane (GLiNER)

**A caution that is part of the design:** the eval set is the fitness function, so the eval set is what can be gamed (the DGM paper's objective-hacking lesson). Rules here can only overfit as far as the evals are narrow — grow the eval set with every new document, and never show proposers the expected answers.
