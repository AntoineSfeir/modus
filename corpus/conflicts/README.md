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
