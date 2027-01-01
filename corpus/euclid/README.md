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
6, 8, 9, 10, 11, 13 and 15 to 20. In that file a person wrote what to draw and which
cases there are, and modus works out why it's true. It can also
[come up with the drawing](#coming-up-with-the-drawing).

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
- Propositions 7, 12 and 14, and everything after 20, aren't done. 8 is proved
  a different way from Euclid's, without 7.

## Coming up with the drawing

```
$ npx tsx src/cli.ts discover corpus/euclid/book-1.proofs corpus/euclid/found.proofs
```

This gives modus the theorems without their proofs. It has to choose what to draw
and which cases to look at, building on what it found before. The result is
`found.proofs`, which is what the app shows.

It finds 16 of the 18 entries. 4 of those need nothing drawn. Most take under a
second, and proposition 2 takes about 25.

- **Proposition 2**: the same four steps as Euclid, after trying 500,000 things. It
  also saw that they don't work if two of the points are the same, and drew that
  case differently.
- **Proposition 6**: cut the longer side down to the shorter, and that's impossible.
- **Proposition 16**, second half: one added point, where the handwritten proof used two.
- **Not found**: proposition 13, and the first half of 16. They keep the
  handwritten proofs, and later theorems rest on them.

How it works: it makes rough sketches with real coordinates, and only tries to
prove a drawing when the result looks right in all of them. A sketch never counts
as a reason: the same kernel checks what it finds. That matters. For proposition 2
it suggested drawings that work in every sketch but fail if two points coincide,
and they were refused.

**On theorems it hadn't been built around, it does much worse.** Propositions 21 to
26 were written down first, then tried with the search unchanged: it proved 2 of 6,
and one of those relies on another it couldn't prove. With two things fixed since,
it finds 4, but they no longer count as unseen. See `next.proofs`.

**Then parallel lines.** Propositions 27 to 34 were also written down before it
tried them, and this time it proved 7 of 10 on the first try. 3 of those stand on
their own, and 4 rely on proposition 27, which it couldn't prove. Most needed
little or nothing drawn. See `parallels.proofs`, which also says what had to be
worded differently from Euclid.

Afterwards, 27 turned out to be missing a reason: that a line has two sides. With
that it finds 27 too. It finds 30 if it's given a stepping stone, that there's only
one parallel through a point. 32 has a proof that checks out, but modus doesn't
find it. See `more.proofs`.

**Then practice.** `modus practise` draws random figures, looks for what's always
true of them, and tries to prove what it can't already see. It keeps what isn't
obvious from the rest. In 5 rounds of a minute, with 24 copies at once, it kept 11
theorems (`practice.proofs`). It also lists what it has never seen fail but can't
prove. The strongest is proposition 37.

To see if that helps, two copies took the same exam, written down beforehand
(`exam.proofs`). It was a tie: 10 of 17 each. Practice made one proof about ten
times quicker, using a theorem it had come up with itself, but it didn't let it
prove anything more.

What it was still given: the theorems, their order, and the list of axioms, all
chosen by a person who knew the proofs. Combining steps that had worked together
into one was tried too. It found nothing more, so it was left out.

## The text

`book-1.elements` is Thomas L. Heath's translation (1908), from the
[Perseus Digital Library](https://www.perseus.tufts.edu/), Tufts University:
[source file](https://github.com/PerseusDL/canonical-greekLit/blob/master/data/tlg1799/tlg001/tlg1799.tlg001.perseus-eng2.xml).
It is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/),
and so is this version of it. Changes: converted to plain text, with Heath's
commentary, labels and figures left out. `scripts/build-euclid.py` does this.

`logic.rules` has the reasoning, and works for any set of proofs that cite each
other. `about.json` has the familiar names and example questions.
