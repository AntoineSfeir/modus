#!/usr/bin/env python3
"""Build corpus/conflicts: the invented gazette with unreliable sources mixed in.

Starts from corpus/invented (run build-invented-corpus.py first), adds items
that contradict it, items that merely repeat it, and items that look like
contradictions but aren't, then renumbers everything so position gives nothing
away. Extraction of the original items is reused. Deterministic.

    python3 scripts/build-conflicts-corpus.py
"""
import importlib.util, json, random, re, shutil
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / "corpus" / "invented", ROOT / "corpus" / "conflicts"
spec = importlib.util.spec_from_file_location("world", ROOT / "scripts" / "build-invented-corpus.py")
w = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)
rng = w.rng = random.Random(777)

LO, HI = date(1900, 1, 1), date(2100, 1, 1)
day = lambda s: date.fromisoformat(s) if s else None
POOL = {"works_for": w.COMPANIES, "owned_by": w.COMPANIES, "based_in": w.TOWNS,
        "in_province": w.PROVINCES, "mentored_by": w.PEOPLE}


# Filler that denies or sits awkwardly with something. Harmless unless the
# world says otherwise, in which case it is a contradiction the key would miss.
DENIALS = [
    ("works_for", r"Contrary to a report printed on [^,]+, (?P<s>.+?) has never worked for (?P<o>.+?)\."),
    ("works_for", r"(?P<s>.+?) turned down an offer from (?P<o>.+?) on .+"),
    ("owned_by", r"A rumour that (?P<s>.+?) had been sold to (?P<o>.+?) was denied .+"),
    ("owned_by", r"Talks for (?P<o>.+?) to buy (?P<s>.+?) collapsed .+"),
    ("based_in", r"(?P<s>.+?) considered moving its head office to (?P<o>.+?) but .+"),
]


def clashes(line, stated):
    return any((m := re.fullmatch(p, line)) and (r, m["s"], m["o"]) in stated for r, p in DENIALS)


def overlap(f, g):
    return max(f["a"] or LO, g["a"] or LO) <= min(f["b"] or HI, g["b"] or HI)


def main():
    # Every statement, as (relation, subject, object, from, to, document).
    known = json.loads((SRC / "triples.json").read_text())
    facts = [{"r": t["relation"], "s": t["subject"], "o": t["object"], "a": day(t["valid_from"]),
              "b": day(t["valid_to"]), "doc": Path(path).name}
             for path, ts in known["docs"].items() for t in ts]
    by = lambda r: [f for f in facts if f["r"] == r]
    added = []

    def add(kind, r, s, o, a, b):
        added.append({"r": r, "s": s, "o": o, "a": a, "b": b, "doc": f"new-{len(added)}", "kind": kind})

    for r, n in {"works_for": 7, "owned_by": 6, "based_in": 5, "in_province": 3, "mentored_by": 3}.items():
        for f in rng.sample(by(r), n):
            wrong = rng.choice([x for x in POOL[r] if x not in (f["s"], f["o"])])
            a, b = f["a"], f["b"]
            if a:  # a different but overlapping period
                a = a + timedelta(days=rng.randrange(20, 300))
                b = b and b + timedelta(days=rng.randrange(-200, 200))
            add("false", r, f["s"], wrong, a, b)
    for r, n in {"works_for": 7, "owned_by": 4, "based_in": 4, "mentored_by": 2}.items():
        for f in rng.sample(by(r), n): add("repeat", r, f["s"], f["o"], f["a"], f["b"])
    # An extra job or owner that fits entirely inside a gap.
    gaps = []
    for r in ("works_for", "owned_by"):
        for f in by(r):
            later = sorted(g["a"] for g in by(r) if g["s"] == f["s"] and f["b"] and g["a"] > f["b"])
            if later and (later[0] - f["b"]).days > 150: gaps.append((f, later[0]))
    for f, nxt in rng.sample(gaps, 9):
        a = f["b"] + timedelta(days=25)
        add("fits", f["r"], f["s"], rng.choice([x for x in POOL[f["r"]] if x not in (f["s"], f["o"])]),
            a, nxt - timedelta(days=25))

    texts = {p.name: p.read_text().split("\n\n", 1)[1] for p in (SRC / "docs").iterdir()}
    for f in added:
        body = [w.say(f["r"], f["s"], f["o"], f["a"], f["b"]), w.decoy()] + rng.sample(w.FILLER, 2)
        rng.shuffle(body)
        texts[f["doc"]] = "\n\n".join(body) + "\n"
    stated = {(f["r"], f["s"], f["o"]) for f in facts + added}
    dropped = 0
    for name, text in texts.items():
        lines = text.strip().split("\n\n")
        keep = [x for x in lines if not clashes(x, stated)]
        dropped += len(lines) - len(keep)
        texts[name] = "\n\n".join(keep) + "\n"
    order = sorted(texts)
    rng.shuffle(order)
    number = {name: i for i, name in enumerate(order, 1)}
    if (OUT / "docs").exists(): shutil.rmtree(OUT / "docs")
    (OUT / "docs").mkdir(parents=True)
    for name, i in number.items():
        (OUT / "docs" / f"item-{i:03}.md").write_text(f"# Gazette item {i}\n\n{texts[name]}")
    path = lambda name: f"corpus/conflicts/docs/item-{number[name]:03}.md"
    (OUT / "triples-known.json").write_text(json.dumps({
        "extractor": known["extractor"],
        "docs": {path(Path(p).name): ts for p, ts in sorted(known["docs"].items())}}, indent=1, ensure_ascii=False) + "\n")

    world = facts + added
    conflicts = sorted({tuple(sorted((number[f["doc"]], number[g["doc"]]))) for i, f in enumerate(world)
                        for g in world[i + 1:] if f["r"] == g["r"] and f["s"] == g["s"] and f["o"] != g["o"] and overlap(f, g)})

    # Retract half the false items, some of the repeated facts' sources, and
    # some honest sources that questions depend on.
    false = [f for f in added if f["kind"] == "false"]
    repeats = [f for f in added if f["kind"] == "repeat"]
    def original(f): return next(g for g in facts if (g["r"], g["s"], g["o"], g["a"]) == (f["r"], f["s"], f["o"], f["a"]))
    gone = {f["doc"] for f in rng.sample(false, 12)}
    gone |= {(f if rng.random() < 0.5 else original(f))["doc"] for f in rng.sample(repeats, 8)}
    gone |= {d for d in rng.sample(sorted({f["doc"] for f in facts} - gone), 25)}

    index = {}
    for f in world: index.setdefault((f["r"], f["s"]), []).append(f)

    def answers(rels, s, when, without=frozenset()):
        ends = {s}
        for r in rels:
            ends = {f["o"] for e in ends for f in index.get((r, e), []) if f["doc"] not in without
                    and (f["a"] or LO) <= when <= (f["b"] or HI)}
        return ends

    questions, seen = [], set()
    want = {"changed": 40, "same": 40}
    for _ in range(400000):
        if not any(want.values()): break
        rel, kind, wording, rels = rng.choice(w.QUESTIONS)
        s = rng.choice(w.COMPANIES if kind == "company" else w.PEOPLE)
        when = w.day(date(2012, 6, 1), date(2024, 6, 1))
        before, after = answers(rels, s, when), answers(rels, s, when, gone)
        group = "changed" if before != after else "same"
        steady = all(answers(rels, s, when + timedelta(days=k), x) == y for k in (-40, 40) for x, y in ((frozenset(), before), (gone, after)))
        if (rel, s) in seen or not want[group] or not before or not steady: continue
        seen.add((rel, s)); want[group] -= 1
        questions.append({"goal": f"{s.lower().replace(' ', '_')} {rel} ?a", "at": when.isoformat(),
                          "question": wording.format(s=s, d=w.d(when)), "split": "test",
                          "expected": [{"?a": a} for a in sorted(after)], "changed": group == "changed"})
    assert not any(want.values()), want
    rng.shuffle(questions)
    (OUT / "evals.json").write_text(json.dumps(questions, indent=1) + "\n")
    retracted = sorted(number[d] for d in gone)
    (OUT / "key.json").write_text(json.dumps({"conflicts": conflicts, "retracted": retracted,
        "added": sorted(number[f["doc"]] for f in added)}, indent=1) + "\n")
    print(dropped, "clashing filler lines dropped;", len(texts), "items;", len(added), "added;", len(conflicts), "conflicting pairs;", len(retracted), "retracted;",
          len(questions), "questions,", sum(not q["expected"] for q in questions), "now unanswerable,",
          sum(len(q["expected"]) > 1 for q in questions), "with several answers")


main()
