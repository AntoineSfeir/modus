# Buildings: knowledge with no language in it

Two real building models, read directly into facts and reasoned about with the
rules in `egress.rules`. No language model is involved at any point.

| | Duplex apartment | Medical clinic |
|---|---|---|
| Rooms / doors | 21 / 14 | 269 / 254 |
| Facts read | 313 | 2,943 |
| Rooms with a way out | 20 | 259 |
| Trapped | 1 (the roof) | 3 |
| Can't tell | 0 | 7 |

- **Checked independently.** `scripts/check-building.py` reads the doors with
  its own parser and walks the building itself. It agrees with modus on the
  number of ways out of all 290 rooms. It takes stairs and open-plan
  connections from modus, so those are not independently checked.
- **It found a real oddity.** In the clinic, toilet 1D04 has no door in the
  model. The other two are a mechanical penthouse, which also has no door, and
  an "open to below" void.
- **It knows what it doesn't know.** The model leaves 54 things open in the
  clinic, such as 18 doors linked to no room. Until someone declares the
  records complete, modus won't call any room trapped. Even then, a room next
  to a loose end is "can't tell".

That last point was learned the hard way. The first version missed the top of
the duplex's stairs, and once told the records were complete it declared the
whole upper floor trapped. It had listed those stairs as gaps.

**What to be careful of.** Ten of the clinic's unlinked doors are in glass or
chain-link walls and could be entrances, so "trapped" here means "no way out
that the model records". The rules are a demonstration, not a building code.

## Learning a concept from examples

`concept` is shown things that are and aren't something and works out a rule,
using values, limits, counts, absence, and neighbours. To test it, a separate
script invented 12 random hidden rules about the clinic's rooms. modus saw half
the rooms with their labels and classified the other half.

| | Unseen rooms right |
|---|---|
| modus, 12 hidden rules | 1,595 of 1,620 (98.5%) |
| Always guessing the commoner answer | 64.4% |
| modus, a real label: called "corridor" by the architects | 128 of 135 |
| Guessing, on that label | 118 of 135 |

It learned that a corridor is, roughly, a room leading to four or more others
that isn't huge. It never saw the names.

- **Scored once**, on the first version of the learner.
- **The hidden rules suit it.** They're built from sizes, counts, storeys, and
  neighbours, which are the kinds of condition it looks for, and two of the 12
  repeat others. A concept needing anything else would do worse.
- **Nine of the 12 were perfect.** The other three all involve "not open to
  another room". Openings are recorded in one direction only, so it couldn't
  express that, and it learned lookalike rules instead.
- On corridors it found 16 of 17, but wrongly called 6 other rooms corridors.

## Reproduce

```bash
scripts/fetch-buildings.sh
export MODUS_DB=clinic.db
npx tsx src/cli.ts sense data/buildings/clinic.ifc
npx tsx src/cli.ts load-rules corpus/buildings/egress.rules
npx tsx src/cli.ts complete type joins leads open_to open_edge open_ended starts_in ends_in \
  on_storey elevation_m area_m2 leads_to reaches loose_end exit escapes_by has_door has_room
npx tsx src/cli.ts ask "?r trapped yes"
npx tsx src/cli.ts ask "room_2d01 escapes_by ?door"
npx tsx src/cli.ts what-if --remove "door_252441 ?r ?o" --show ways_out
python3 scripts/hidden-concepts.py clinic.db data/buildings/concepts.json
npx tsx scripts/score-concepts.mts data/buildings/concepts.json
```

Models: [buildingSMART community sample files](https://github.com/buildingsmart-community/Community-Sample-Test-Files),
CC BY 4.0 (Duplex_A_20110907 and Clinic_Architectural). They are downloaded, not
stored here.
