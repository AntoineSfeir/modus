# Euclid's Elements, Book I

48 theorems from about 300 BC, ending with the Pythagorean theorem and its
converse. Every proof cites what each step relies on, such as `[I. 29]` or
`[Post. 5]`. modus reads those citations, without a language model, and follows
them down to the axioms.

```
$ export MODUS_DB=euclid.db
$ npx tsx src/cli.ts demo
$ npx tsx src/cli.ts what-if --remove "postulate_5 accepted yes" --show proved
Imagined only: 0 would become true, 19 would stop being true.
```

## Is it right?

The fifth postulate, about parallel lines, was doubted for 2,000 years, and
dropping it led to non-Euclidean geometry. So which theorems need it is well
known: propositions 1 to 28 and 31 don't, and the other 19 do. modus gets
exactly that, and a test checks it.

## What it isn't

- **modus doesn't check the proofs or find new ones.** It works out what rests
  on what, taking Euclid's word for each step. It wouldn't notice a bad one.
- **"Could no longer be proved" means by this route.** Another proof might exist.
- **Only what's cited counts.** Proposition 6 cites nothing, so modus reports
  that it doesn't know what 6 relies on. Gaps found since, like the crossing
  circles assumed in proposition 1, aren't marked in the text either.

## The text

`book-1.elements` is Thomas L. Heath's translation (1908), from the
[Perseus Digital Library](https://www.perseus.tufts.edu/), Tufts University:
[source file](https://github.com/PerseusDL/canonical-greekLit/blob/master/data/tlg1799/tlg001/tlg1799.tlg001.perseus-eng2.xml).
It is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/),
and so is this version of it. Changes: converted to plain text, with Heath's
commentary, labels and figures left out. `scripts/build-euclid.py` does this.

`logic.rules` has the reasoning, and works for any set of proofs that cite each
other. `about.json` has the familiar names and example questions.
