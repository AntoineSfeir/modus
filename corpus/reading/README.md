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
