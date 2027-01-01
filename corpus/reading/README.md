# Reading test

Which model should read web pages for `learn --web`, and does it need the whole page?

24 questions about 16 Wikipedia pages, pinned to exact revisions in `pages.json`.
16 have an answer on the page. 8 don't, and the right response is to say nothing.

**Decided before any model was run:** an answer counts as right only if every
answer kept is in the key. Giving any other answer is wrong; giving none when
there is one is missed. Wrong is worse than missed, since modus would believe
it. The cheapest option with no wrong answers and the fewest misses becomes the default.

The code that picks parts of a page was adjusted once, before any model was
run, after a text search showed it skipped one answer on these same pages. So
these results may flatter it a little on pages it hasn't seen.

## Results

| Reader | Right | Wrong | Missed | Cost per page |
|---|---|---|---|---|
| Haiku 5.5, parts | 70 of 72 (3 passes) | 2 | 0 | 0.05¢ |
| Haiku 5.5, whole page | 23 of 24 | 0 | 1 | 0.22¢ |
| **Sonnet 5.6, parts** | **48 of 48 (2 passes)** | **0** | **0** | **0.99¢** |
| Opus 5.6, parts | 24 of 24 | 0 | 0 | 1.93¢ |
| Opus 5.5, parts | 24 of 24 | 0 | 0 | 1.91¢ |
| Opus 5.5, whole page (the old way) | 6 of 6, 18 not run | 0 | 0 | 7.53¢ |

By the rule above, Sonnet 5.6 reading parts of the page is the default.

- **Haiku's three slips were all wording.** It said "Charterhouse School in
  Godalming, Surrey" and "the British comedy series Monty Python's Flying
  Circus": true, but not names that would match anything else modus knows. At a
  twentieth of the price it's a fair choice: `MODUS_MODEL=claude-haiku-5-5`.
- **The test is small and fairly easy.** The pages are well known, so a model
  may know the answers already, and it can't separate Sonnet from Opus.
- **"Whole page" means its first 60,000 characters.** The spending limit
  stopped the last row early, so its cost rests on six pages.
- **The page was given.** This doesn't test finding the right one.

The whole run cost $1.94. Every answer is in `results.json`.

## Reproduce

Needs an API key, and spends money up to the limit given:

```
npx tsx scripts/prepare-reading.mts
npx tsx scripts/score-reading.mts 2.90 data/reading/results.json
```
