#!/usr/bin/env python3
"""Invent hidden rules about the clinic's rooms, and label every room by them.

Works from the stored facts with its own code, so the labels don't depend on
modus's reasoning. Writes concepts.json: one entry per concept with the rule in
words (never shown to the learner) and training and test examples.

    python3 scripts/hidden-concepts.py clinic.db out.json
"""
import json, random, sqlite3, sys
from collections import defaultdict

rng = random.Random(20270101)
db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
f = defaultdict(list)
for s, r, o in db.execute("select subject, relation, object from facts"): f[r].append((s, o))
rooms = sorted(s for s, o in f["type"] if o == "room")
area = {s: float(o) for s, o in f["area_m2"]}
storey = dict(f["on_storey"])
called = dict(f["called"])
width = {s: float(o) for s, o in f["width_m"]}
doors = defaultdict(set)
for d, r in f["joins"]: doors[r].add(d)
beside = defaultdict(set)
for ds in [doors]:
    by_door = defaultdict(set)
    for r, dd in ds.items():
        for d in dd: by_door[d].add(r)
    for rs in by_door.values():
        for a in rs: beside[a] |= rs - {a}
for a, b in f["open_to"]: beside[a].add(b); beside[b].add(a)
outside = {d for d, _ in f["leads"]}

def condition():
    k = rng.randrange(7)
    if k == 0: t = round(rng.choice(sorted(area.values())), 1); return f"area > {t}", lambda r: area[r] > t
    if k == 1: t = round(rng.choice(sorted(area.values())), 1); return f"area < {t}", lambda r: area[r] < t
    if k == 2: n = rng.choice([1, 2, 3]); return f"more than {n} doors", lambda r: len(doors[r]) > n
    if k == 3: n = rng.choice([2, 3]); return f"fewer than {n} doors", lambda r: len(doors[r]) < n
    if k == 4: s = rng.choice(["first floor", "second floor"]); return f"on the {s}", lambda r: storey.get(r) == s
    if k == 5: return "next to a corridor", lambda r: any(called.get(b) == "corridor" for b in beside[r])
    return "not open to another room", lambda r: not any(r in p for p in f["open_to"])

concepts = []
while len(concepts) < 12:
    parts = [condition() for _ in range(rng.choice([1, 2, 2, 3]))]
    if len({p[0] for p in parts}) < len(parts): continue
    joiner = "and" if len(parts) < 3 else rng.choice(["and", "or"])
    if joiner == "and": test = lambda r, ps=parts: all(p[1](r) for p in ps)
    else: test = lambda r, ps=parts: (ps[0][1](r) and ps[1][1](r)) or ps[2][1](r)
    words = " and ".join(p[0] for p in parts) if joiner == "and" else f"({parts[0][0]} and {parts[1][0]}) or {parts[2][0]}"
    yes = [r for r in rooms if test(r)]
    if not 0.15 < len(yes) / len(rooms) < 0.6: continue
    concepts.append((words, set(yes), []))
concepts.append(("REAL LABEL: called 'corridor' by the architects", {r for r in rooms if called.get(r) == "corridor"}, ["called"]))

out = []
for words, yes, ignore in concepts:
    order = rng.sample(rooms, len(rooms))
    half = len(order) // 2
    ex = [{"name": r, "positive": r in yes} for r in order]
    out.append({"hidden_rule": words, "ignore": ignore, "train": ex[:half], "test": ex[half:]})
json.dump(out, open(sys.argv[2], "w"), indent=1)
print(len(out), "concepts over", len(rooms), "rooms")
