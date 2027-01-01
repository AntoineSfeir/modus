#!/usr/bin/env python3
"""Build corpus/invented: news items from a world that does not exist.

Nothing here can be known from memory, and the answer key is complete because
the world is generated first and written about second. Deterministic.

    python3 scripts/build-invented-corpus.py
"""
import json, random, shutil
from datetime import date, timedelta
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "corpus" / "invented"
rng = random.Random(20261231)
START, END = date(2008, 1, 1), date(2024, 12, 31)


def names(heads, tails, n, sep=""):
    pool = [h + sep + t for h in heads for t in tails]
    rng.shuffle(pool)
    return pool[:n]


PROVINCES = ["Ostrava Reach", "Lower Venn", "Carrowmark", "The Saltings", "Upper Thessaly Vale", "Brannock"]
TOWNS = names(["Kel", "Mar", "Dun", "Ash", "Wex", "Tor", "Hal", "Pen"], ["holt", "wick", "mouth", "bridge", "stow"], 40)
COMPANIES = names(["Harrow", "Pell", "Quillon", "Varden", "Tamsin", "Orrery", "Blackmere", "Sorrel", "Cinder", "Lowell"],
                  ["Shipping", "Mills", "Instruments", "Glassworks", "Foundry", "Textiles"], 60, " ")
PEOPLE = names(["Ines", "Tobias", "Maren", "Callum", "Odette", "Rufus", "Sanna", "Leopold", "Brigid", "Anselm", "Dora", "Piet"],
               ["Vasko", "Hallam", "Okereke", "Lindqvist", "Farrow", "Dimas", "Thorne", "Achterberg", "Moss", "Karim"], 120, " ")


def day(a, b):
    return a + timedelta(days=rng.randrange((b - a).days))


def timeline(pick, p_change, p_gap=0.0, p_none=0.0):
    """[(value, from, to)]: consecutive periods, sometimes with gaps."""
    if rng.random() < p_none:
        return []
    out, t, last = [], day(START, date(2012, 1, 1)), None
    while True:
        value = pick(last)
        if rng.random() < p_change and (END - t).days > 1600:
            end = day(t + timedelta(days=700), min(END - timedelta(days=500), t + timedelta(days=2600)))
            out.append((value, t, end))
            t = end + timedelta(days=rng.randrange(200, 700) if rng.random() < p_gap else 1)
            last = value
        else:
            out.append((value, t, None))
            return out


def other(pool):
    return lambda last: rng.choice([x for x in pool if x != last])


province = {t: PROVINCES[i % len(PROVINCES)] for i, t in enumerate(TOWNS)}
hq = {c: timeline(other(TOWNS), 0.45) for c in COMPANIES}
owner = {c: timeline(other(COMPANIES[:i]), 0.4, p_gap=0.3, p_none=0.3) if i > 3 else [] for i, c in enumerate(COMPANIES)}
job = {p: timeline(other(COMPANIES), 0.65, p_gap=0.35) for p in PEOPLE}
mentor = {p: rng.choice(PEOPLE[:i]) for i, p in enumerate(PEOPLE) if i > 5 and rng.random() < 0.75}


def d(x):
    return f"{x.day} {x:%B %Y}"


FIRST = lambda p: p.split()[0]
LAST = lambda p: p.split()[1]


def say(rel, s, o, a=None, b=None):
    """One of several ways to state a fact. Both dates are always together."""
    if rel == "in_province":
        return rng.choice([
            f"{s} lies in {o}, a fact its residents rarely let visitors forget.",
            f"The provincial council of {o} confirmed new lighting for the market square in {s}, one of its towns.",
            f"{s}, in {o}, recorded its wettest spring in a decade."])
    if rel == "mentored_by":
        return rng.choice([
            f"{s} credits an early apprenticeship under {o} for a lifelong eye for detail.",
            f"{o} took on {s} as a protégé years ago, and the two still speak every week.",
            f"Asked who taught them the trade, {s} named {o} without hesitating.",
            f"{s} was mentored by {o}."])
    if rel == "based_in":
        if b: return rng.choice([
            f"{s} kept its head office in {o} from {d(a)} until {d(b)}.",
            f"Between {d(a)} and {d(b)}, {s} was run from {o}.",
            f"Old letterheads show {s} headquartered in {o}; the lease ran from {d(a)} to {d(b)}."])
        return rng.choice([
            f"{s} has had its head office in {o} since {d(a)}.",
            f"On {d(a)} {s} opened its present headquarters in {o}.",
            f"{s} has been run from {o} ever since {d(a)}."])
    if rel == "owned_by":
        if b: return rng.choice([
            f"{s} belonged to {o} from {d(a)} to {d(b)}.",
            f"{o} bought {s} on {d(a)} and sold it on {d(b)}.",
            f"For a spell, {d(a)} to {d(b)}, {s} was a subsidiary of {o}."])
        return rng.choice([
            f"{o} completed its purchase of {s} on {d(a)} and has owned it since.",
            f"{s} has been a wholly owned subsidiary of {o} since {d(a)}.",
            f"Since {d(a)}, {s} has belonged to {o}."])
    if b: return rng.choice([
        f"{s} worked for {o} from {d(a)} to {d(b)}.",
        f"{s} joined {o} on {d(a)} and left on {d(b)}.",
        f"Payroll records place {s} at {o} between {d(a)} and {d(b)}.",
        f"{s} was on the staff of {o}. {LAST(s)} started there on {d(a)} and handed in the keys on {d(b)}."])
    return rng.choice([
        f"{s} has worked for {o} since {d(a)}.",
        f"{s} joined {o} on {d(a)} and is still there.",
        f"{o} hired {s} on {d(a)}, and {FIRST(s)} has stayed ever since."])


def decoy():
    """True to the world's spirit, but states no fact in the schema."""
    c, c2 = rng.sample(COMPANIES, 2)
    p, p2 = rng.sample(PEOPLE, 2)
    t, x = rng.choice(TOWNS), d(day(START, END))
    return rng.choice([
        f"Talks for {c} to buy {c2} collapsed on {x}, and no sale took place.",
        f"{p} turned down an offer from {c} on {x}.",
        f"{c} considered moving its head office to {t} but decided against it.",
        f"{p} and {p2} shared a stage at the {t} trade fair on {x}.",
        f"{c} delivered a large order to {c2} on {x}.",
        f"Contrary to a report printed on {x}, {p} has never worked for {c}.",
        f"{p} spent a holiday in {t} and wrote a cheerful letter about it.",
        f"A rumour that {c} had been sold to {c2} was denied by both on {x}."])


FILLER = [
    "The brass band played regardless of the rain.", "Tea was served afterwards.",
    "Attendance was higher than last year, according to the organisers.",
    "A correction to last week's crossword appears on page nine.",
    "Readers are invited to send in photographs.", "The bakery sold out before noon.",
    "No one could say who had painted the railings.", "Repairs to the clock tower continue.",
    "The editor thanks all who wrote in.", "Ferry times are unchanged."]

# relation, subject kind, wording, path
QUESTIONS = [
    ("company_province", "company", "In which province was the head office of {s} on {d}?", ["based_in", "in_province"]),
    ("owner_province", "company", "On {d}, in which province was the head office of the company that owned {s}?", ["owned_by", "based_in", "in_province"]),
    ("employer_owner", "person", "Which company owned the employer of {s} on {d}?", ["works_for", "owned_by"]),
    ("employer_province", "person", "In which province was the head office of {s}'s employer on {d}?", ["works_for", "based_in", "in_province"]),
    ("employer_owner_province", "person", "On {d}, in which province was the head office of the company that owned {s}'s employer?", ["works_for", "owned_by", "based_in", "in_province"]),
    ("mentor_employer", "person", "Which company did {s}'s mentor work for on {d}?", ["mentored_by", "works_for"]),
    ("mentor_province", "person", "On {d}, in which province was the head office of the company {s}'s mentor worked for?", ["mentored_by", "works_for", "based_in", "in_province"]),
]
PER_SPLIT = {"train": 6, "test": 9}

TABLE = {"based_in": hq, "owned_by": owner, "works_for": job}


def step(rel, s, when):
    if rel == "in_province": return province[s]
    if rel == "mentored_by": return mentor.get(s)
    return next((v for v, a, b in TABLE[rel][s] if a <= when and (b is None or when <= b)), None)


def answer(path, s, when):
    for rel in path:
        s = step(rel, s, when)
        if s is None: return None
    return s


def near_edge(path, s, when):
    """Too close to a change for the question to be fair."""
    return len({answer(path, s, when + timedelta(days=k)) for k in (-45, 0, 45)}) > 1


def main():
    facts = [("in_province", t, p, None, None) for t, p in province.items()]
    facts += [("mentored_by", s, m, None, None) for s, m in mentor.items()]
    for rel, table in TABLE.items():
        facts += [(rel, s, v, a, b) for s, periods in table.items() for v, a, b in periods]
    rng.shuffle(facts)

    if (OUT / "docs").exists(): shutil.rmtree(OUT / "docs")
    (OUT / "docs").mkdir(parents=True)
    sentences = [say(*f) for f in facts]
    docs = []
    while sentences:
        k = rng.choice([1, 1, 2, 2, 3])
        docs.append([sentences.pop() for _ in range(min(k, len(sentences)))])
    docs += [[] for _ in range(150)]
    rng.shuffle(docs)
    for i, body in enumerate(docs, 1):
        body = body + [decoy() for _ in range(rng.choice([1, 2, 2, 3]))] + rng.sample(FILLER, 2)
        rng.shuffle(body)
        (OUT / "docs" / f"item-{i:03}.md").write_text(f"# Gazette item {i}\n\n" + "\n\n".join(body) + "\n")

    # Subjects never cross splits.
    split_of = {}
    for pool in (COMPANIES, PEOPLE):
        shuffled = rng.sample(pool, len(pool))
        for i, s in enumerate(shuffled): split_of[s] = "train" if i % 5 < 2 else "test"
    questions = []
    for rel, kind, wording, path in QUESTIONS:
        for split, n in PER_SPLIT.items():
            pool = [s for s in (COMPANIES if kind == "company" else PEOPLE) if split_of[s] == split]
            if path[0] == "mentored_by": pool = [s for s in pool if s in mentor]
            # About one in six has no answer; the rest do.
            unanswerable, used, made = n // 6 if rel != "company_province" else 0, set(), 0
            for _ in range(20000):
                if made == n: break
                s, when = rng.choice(pool), day(date(2012, 6, 1), date(2024, 6, 1))
                a = answer(path, s, when)
                if s in used or near_edge(path, s, when) or (a is None) != (made < unanswerable): continue
                used.add(s); made += 1
                questions.append({
                    "goal": f"{s.lower().replace(' ', '_')} {rel} ?a", "at": when.isoformat(),
                    "question": wording.format(s=s, d=d(when)), "split": split,
                    "expected": [] if a is None else [{"?a": a}]})
            assert made == n, (rel, split, made)
    (OUT / "evals.json").write_text(json.dumps(questions, indent=1) + "\n")
    (OUT / "facts.json").write_text(json.dumps([
        {"subject": s, "relation": r, "object": o, "valid_from": a and a.isoformat(), "valid_to": b and b.isoformat()}
        for r, s, o, a, b in facts], indent=1) + "\n")
    size = sum(f.stat().st_size for f in (OUT / "docs").iterdir())
    print(f"{len(docs)} documents, {size:,} characters, {len(facts)} facts")
    for s in PER_SPLIT:
        qs = [q for q in questions if q["split"] == s]
        print(s, len(qs), "questions,", sum(not q["expected"] for q in qs), "with no answer")


if __name__ == "__main__":
    main()
