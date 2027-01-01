#!/usr/bin/env python3
"""Recompute modus's evacuation answers without using any of its code.

Reads door connections straight from the IFC file with its own parsing and
walks the building itself. Stairs and open-plan connections come from modus's
stored facts, so this checks the reasoning and the door reading, not that
geometry.   python3 scripts/check-building.py model.ifc modus.db
"""
import re, sqlite3, sys
from collections import Counter, defaultdict, deque

text = open(sys.argv[1], encoding="latin-1").read()
db = sqlite3.connect(f"file:{sys.argv[2]}?mode=ro", uri=True)
ent = {m[1]: (m[2], m[3]) for m in re.finditer(r"^#(\d+) *= *(\w+)\((.*)\);\s*$", text, re.M)}
strings = lambda a: re.findall(r"'((?:[^']|'')*)'", a)
refs = lambda a: re.findall(r"#(\d+)", a)
spaces = {i: "room " + strings(a)[1].lower() for i, (t, a) in ent.items() if t == "IFCSPACE"}
ground = {i for i, (t, a) in ent.items() if t == "IFCBUILDINGSTOREY" and abs(float(a.rsplit(",", 1)[1])) < 1}
at_ground = {d for t, a in ent.values() if t == "IFCRELCONTAINEDINSPATIALSTRUCTURE" and refs(a)[-1] in ground for d in refs(a)}
rooms_of, outside = defaultdict(set), set()
for t, a in ent.values():
    if t == "IFCRELSPACEBOUNDARY":
        r = refs(a)
        if len(r) > 2 and ent[r[2]][0] == "IFCDOOR":
            rooms_of[r[2]].add(spaces[r[1]])
            if a.endswith(".EXTERNAL."): outside.add(r[2])
links = defaultdict(set)
def link(a, b): links[a].add(b); links[b].add(a)
for rooms in rooms_of.values():
    for a in rooms:
        for b in rooms:
            if a != b: link(a, b)
for a, b in db.execute("select subject, object from facts where relation='open_to'"): link(a, b)
for a, b in db.execute("select x.object, y.object from facts x join facts y on x.subject=y.subject where x.relation='starts_in' and y.relation='ends_in'"): link(a, b)

def ways_out(room):
    seen, todo = {room}, deque([room])
    while todo:
        for n in links[todo.popleft()] - seen: seen.add(n); todo.append(n)
    return sum(1 for d in outside & at_ground if rooms_of[d] & seen)

counts = {r: ways_out(r) for r in spaces.values()}
for line in sys.stdin:  # "room x<TAB>n" from modus
    r, n = line.rstrip("\n").split("\t")
    want = counts.pop(r)
    if int(n) != want: print("DISAGREE", r, "modus", n, "check", want); sys.exit(1)
if counts: print("modus gave no answer for", sorted(counts)); sys.exit(1)
print("every room agrees")
