# Record labels: a held-out test on real documents

42 Wikipedia excerpts about 14 record labels, a founder of each, and one of
that founder's bands. Questions need two or three facts chained together,
usually from different articles ("In which cities were the bands of Dischord
Records's founders formed?").

- **Answer key:** Wikidata, limited to answers the excerpts mention. No
  language model wrote or checked it.
- **Split:** by label. Seven labels' questions train the rules (38 questions,
  60 answers); the other seven are held out (39 questions, 57 answers).
- **Extraction:** claude-opus-5-6, one pass, without seeing the questions. All
  893 facts passed the quote check.
- **Baselines:** the same model answering the held-out questions in one pass,
  from memory or with all 42 excerpts in front of it.

## Results on the held-out questions

| | Recall | Unconfirmed answers | Precision against the key |
|---|---|---|---|
| modus, strict gate (first attempt) | 7/57 (12%) | 0 | 100% |
| modus, balanced gate | 57/57 (100%) | 50 | 53% |
| LLM from memory | 56/57 (98%) | 94 | 37% |
| LLM given the documents | 57/57 (100%) | 50 | 53% |

**The first attempt failed.** The strict gate rejects a rule if it produces any
answer missing from the key. Wikidata is incomplete, so it rejected correct
rules for producing true answers. The balanced gate (best F1) was designed and
tuned on training questions only, but it was designed *because* the first
held-out score was poor, so treat the second score as a second look at the test
set, not a clean one.

**modus ties the LLM that has the documents; it does not beat it.** What it adds
is a proof with a quote for every step, not better answers.

## What this does not show

- **Which system makes fewer mistakes.** "Unconfirmed" means missing from
  Wikidata, not wrong. 43 of the 50 are the same for modus and the LLM with
  documents. Telling them apart needs people checking answers by hand.
- **Anything about hard questions.** Both score 100% recall, so the test is too
  easy to separate them. The excerpts also fit in one prompt, which is the
  LLM's best case.
- **Robustness.** One domain, one model, one run, famous subjects the model
  already knows.

Known errors in modus's answers: one person under two names ("Alan McGee" and
"Alan John McGee") counts as two people.

## Reproduce

```bash
export MODUS_DB=labels.db
npx tsx src/cli.ts import-triples corpus/labels/domain.json corpus/labels/triples.json
npx tsx src/cli.ts load-evals corpus/labels/evals.json
npx tsx src/cli.ts evolve --gate balanced      # or strict, for the first attempt
npx tsx src/cli.ts compare corpus/labels/runs/closed-book.json corpus/labels/runs/open-book.json
```

`ingest` and `baseline` redo the extraction and baselines through the API.
`scripts/build-labels-corpus.py` rebuilds the answer key from today's Wikidata,
which may differ. Text licensing is in [SOURCES.md](SOURCES.md).
