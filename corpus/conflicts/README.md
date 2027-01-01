# Unreliable sources: contradictions and retractions

The [invented gazette](../invented/README.md) with 50 items mixed in by
`scripts/build-conflicts-corpus.py`: 24 that contradict an existing item, 17
that only repeat one, and 9 that look like contradictions but fit a gap in the
dates. All 516 items are renumbered. This tests what modus is built for:
noticing that sources disagree, naming them, and undoing everything that rested
on a source once it is withdrawn.

## Plan, written before any model saw the new items

**Tasks** (exact wording in `tasks.txt`)

- **A. Contradictions:** list every pair of items that can't both be true.
  There are 27. Errors = pairs missed + false alarms.
- **B. Retraction:** 45 items are withdrawn. Answer 80 questions from what is
  left. The answer changes for 40 and stays the same for 40. Score = questions
  fully right: every expected answer and nothing else.

**Systems**, all using claude-opus-5-6, one run each

1. **modus:** facts from one blind extraction pass, and the seven rules it
   learned on the invented gazette. Nothing is trained here. Extraction of the
   466 original items is reused; only the 50 new ones are extracted.
2. **LLM, reading only:** every item in context, no scripts or searches.
3. **LLM with tools:** may search, write code, and work however it likes.

**Verdict.** On each task modus is compared with the better LLM on that task.

- Task A: a win is at least 3 fewer errors, a loss at least 3 more.
- Task B: a win is at least 6 more questions fully right, a loss at least 6 fewer.
- **Overall, modus wins** if it wins one task and loses neither, and **loses**
  if it loses one and wins neither. Anything else is a tie.

Scored once. Later changes are reported as follow-ups.

**Prediction:** modus and the LLM with tools both come close to perfect, because
the last test showed that this text is regular enough to parse with a script.
The reading-only LLM is the one likely to slip. That would be a tie.

**Known tilts.** For modus: what counts as a contradiction is exactly what its
constraints express, and its rules already cover every question type. For the
LLMs: they get the retraction list up front, so they never have to revise an
answer they already gave, which is the harder and more realistic case.

## Result: a tie, at the ceiling again

| | A: conflicts found | A: false alarms | B: fully right |
|---|---|---|---|
| modus | 27/27 | 0 | 80/80 |
| LLM, reading only | 27/27 | 0 | 80/80 |
| LLM, with tools | 27/27 | 0 | 80/80 |

By the plan above this is a tie. The prediction was right about the verdict but
wrong about the reading-only LLM, which did not slip at all. A log check found
no agent opened the answer key.

**What it shows.** Finding contradictions and undoing a retraction are not
things only modus can do. At this size, an LLM that rereads everything does
both perfectly. This is still one run, on one regular, generated corpus, so it
says nothing about messy text or collections too big to reread.

**What differs is the cost of the next change.**

| | Up front | Each new round of questions or retractions |
|---|---|---|
| modus | about 570,000 tokens of extraction | no tokens; withdrawing 45 sources and listing 428 lost and 99 weakened conclusions took 0.9 s |
| LLM, reading only | none | about 180,000 tokens, 3 min |
| LLM, with tools | none | about 60,000 tokens, 51 s |

Token counts include agent overhead. On these numbers modus breaks even after
about 4 rounds against the reader and 10 against the one with tools. That is an
estimate from single runs, and it flatters modus: the second LLM answered by
writing a parser, which it could keep and rerun for nothing on text this
regular.

## Reproduce

```bash
export MODUS_DB=conflicts.db C=corpus/conflicts
npx tsx src/cli.ts import-triples $C/domain.json $C/triples-known.json
npx tsx src/cli.ts import-triples $C/domain.json $C/triples-new.json
npx tsx src/cli.ts load-rules $C/rules.json
npx tsx src/cli.ts load-constraints $C/constraints.json
npx tsx src/cli.ts load-evals $C/evals.json
npx tsx scripts/score-conflicts.mts $C/runs/reading-conflicts.json $C/runs/tools-conflicts.json
npx tsx src/cli.ts retract $(node -p "require('./$C/key.json').retracted.map(n => '$C/docs/item-' + String(n).padStart(3, '0') + '.md').join(' ')")
npx tsx src/cli.ts compare $C/runs/reading-answers.json $C/runs/tools-answers.json
```
