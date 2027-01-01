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

- **The graph takes Euclid's word for each step.** It shows what rests on what.
  The first theorems are also proved from scratch: see below.
- **"Could no longer be proved" means by this route.** Another proof might exist.
- **Only what's cited counts.** Proposition 6 cites nothing, so modus reports
  that it doesn't know what 6 relies on. Gaps found since, like the crossing
  circles assumed in proposition 1, aren't marked in the text either.

## Checking the proofs

`book-1.proofs` has 16 of the first 20 propositions in a form modus can check: 1, 2, 3, 5,
6, 8, 9, 10, 11, 13 and 15 to 20. Each says what to draw and which cases there are.
modus works out why it's true.

```
$ npx tsx src/cli.ts prove I.5
✓ I.5: In a triangle with two equal sides, the angles at the base are equal.
    needs I.4
    1. triangle ABC   ← given
    2. AB = AC   ← given
    3. angle ABC = angle ACB   ← I.4 (A B C A C B), from 1, 2
```

What came of it:

- **Proposition 5** takes Euclid two extra lines and several steps. modus
  compares the triangle with its own mirror image, a proof credited to Pappus.
- **Proposition 6** cites nothing. It needs propositions 3 and 4.
- **Euclid uses things he never states.** They're marked `unstated` in the file:
  that circles meet where they seem to, that a line from a circle's centre meets
  it, that a line going into a triangle comes out (Pasch's axiom, from 1882), and
  that a triangle can be moved without changing. Proposition 4 rests on that
  last one, so it's taken as an axiom too.

How far to trust it:

- Everything goes through `src/proof/kernel.ts`, which refuses any step that
  doesn't follow. Besides the axioms in the file, it takes for granted what
  "between" means, that the parts of a line, angle or triangle add up, and that
  all right angles are equal. Euclid leaves much of that to the picture.
- `src/test-proof.ts` feeds it false theorems and broken proofs, which must all
  fail, and measures its conclusions on random figures, which must all be true.
- **A person wrote the drawing steps and cases**, some different from Euclid's.
  modus finds the reasons, not yet the constructions.
- Propositions 7, 12 and 14, and everything after 20, aren't done. 8 is proved
  a different way from Euclid's, without 7.

## The text

`book-1.elements` is Thomas L. Heath's translation (1908), from the
[Perseus Digital Library](https://www.perseus.tufts.edu/), Tufts University:
[source file](https://github.com/PerseusDL/canonical-greekLit/blob/master/data/tlg1799/tlg001/tlg1799.tlg001.perseus-eng2.xml).
It is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/),
and so is this version of it. Changes: converted to plain text, with Heath's
commentary, labels and figures left out. `scripts/build-euclid.py` does this.

`logic.rules` has the reasoning, and works for any set of proofs that cite each
other. `about.json` has the familiar names and example questions.
