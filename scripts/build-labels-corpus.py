#!/usr/bin/env python3
"""Build corpus/labels: Wikipedia excerpts plus questions answered by Wikidata.

The answer key comes from Wikidata, not from the documents or a language
model, so extraction, rules, and baselines are all graded by something none of
them produced. Clusters (one label, one founder, one band) alternate between
the train and test splits in alphabetical order, so no entity is in both.

    python3 scripts/build-labels-corpus.py
"""
import json, re, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "corpus" / "labels"
AGENT = "modus-corpus-builder/1.0"
MAX_CHARS = 5000

# Wikipedia titles: (label, founder, one of the founder's bands)
CLUSTERS = [
    ("2 Tone Records", "Jerry Dammers", "The Specials"),
    ("Creation Records", "Alan McGee", "Biff Bang Pow!"),
    ("DFA Records", "James Murphy (electronic musician)", "LCD Soundsystem"),
    ("Deathwish Inc.", "Jacob Bannon", "Converge (band)"),
    ("Dischord Records", "Ian MacKaye", "Fugazi"),
    ("Ecstatic Peace!", "Thurston Moore", "Sonic Youth"),
    ("Epitaph Records", "Brett Gurewitz", "Bad Religion"),
    ("Fat Wreck Chords", "Fat Mike", "NOFX"),
    ("Hellcat Records", "Tim Armstrong", "Rancid (band)"),
    ("K Records", "Calvin Johnson (musician)", "Beat Happening"),
    ("SST Records", "Greg Ginn", "Black Flag (band)"),
    ("Saddle Creek Records", "Conor Oberst", "Bright Eyes (band)"),
    ("Third Man Records", "Jack White", "The White Stripes"),
    ("Young God Records", "Michael Gira", "Swans (band)"),
]


def get(url, params):
    req = urllib.request.Request(url + "?" + urllib.parse.urlencode(params),
                                 headers={"User-Agent": AGENT, "Accept": "application/json"})
    for attempt in range(5):
        time.sleep(1)  # be a polite client
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if attempt == 4 or e.code not in (429, 500, 502, 503, 504):
                raise
            wait = e.headers.get("Retry-After", "")
            wait = int(wait) if wait.isdigit() else 5 * (attempt + 1)
            print(f"HTTP {e.code}; waiting {wait}s", file=sys.stderr)
            time.sleep(wait)


def short(title):
    return re.sub(r" \([^)]*\)$", "", title)


def doc_path(title):
    name = re.sub(r"[^a-z0-9]+", "-", short(title).lower()).strip("-") + ".md"
    return OUT / "docs" / name


def metadata(titles):
    """title -> {qid, title, rev, time}, resolving redirects."""
    q = get("https://en.wikipedia.org/w/api.php", {
        "action": "query", "format": "json", "redirects": 1, "titles": "|".join(titles),
        "prop": "pageprops|revisions", "rvprop": "ids|timestamp"})["query"]
    moved = {r["from"]: r["to"] for r in q.get("redirects", [])}
    pages = {p["title"]: p for p in q["pages"].values()}
    out = {}
    for t in titles:
        p = pages[moved.get(t, t)]
        out[t] = {"qid": p["pageprops"]["wikibase_item"], "title": p["title"],
                  "rev": p["revisions"][0]["revid"], "time": p["revisions"][0]["timestamp"]}
    return out


def excerpt(title):
    d = get("https://en.wikipedia.org/w/api.php", {
        "action": "query", "format": "json", "redirects": 1, "titles": title,
        "prop": "extracts", "explaintext": 1})
    text = next(iter(d["query"]["pages"].values()))["extract"].strip()
    if len(text) > MAX_CHARS:
        cut = text.rfind("\n", 0, MAX_CHARS)
        text = text[: cut if cut > 0 else MAX_CHARS].strip()
    return text


PROPERTIES = {"P264": "signed_to", "P112": "founded_by", "P159": "based_in",
              "P740": "formed_in", "P463": "member_of"}


class Wikidata:
    """Item records, fetched 50 at a time from the ordinary item API."""

    def __init__(self):
        self.items = {}

    def load(self, qids):
        todo = sorted(set(qids) - set(self.items))
        for i in range(0, len(todo), 50):
            batch = todo[i : i + 50]
            d = get("https://www.wikidata.org/w/api.php", {
                "action": "wbgetentities", "format": "json", "ids": "|".join(batch),
                "props": "labels|aliases|claims", "languages": "en|mul"})
            for q in batch:
                self.items[q] = d["entities"].get(q, {})

    def values(self, qid, prop):
        """Best-ranked item values, as Wikidata's own "truthy" statements."""
        claims = self.items[qid].get("claims", {}).get(prop, [])
        ranks = {c["rank"] for c in claims}
        best = "preferred" if "preferred" in ranks else "normal"
        return [c["mainsnak"]["datavalue"]["value"]["id"] for c in claims
                if c["rank"] == best and c["mainsnak"]["snaktype"] == "value"]

    def names(self, qid):
        item = self.items[qid]
        labels, aliases = item.get("labels", {}), item.get("aliases", {})
        main = labels.get("en") or labels.get("mul")
        return [main["value"] if main else qid] + [
            a["value"] for lang in ("en", "mul") for a in aliases.get(lang, [])]


def mentions(text, name):
    """Whole words only: "EMI" is not mentioned by "premises"."""
    return len(name) > 2 and re.search(r"(?<!\w)" + re.escape(name.lower()) + r"(?!\w)", text) is not None


# goal relation, whose cluster role the question is about, path, wording
TEMPLATES = [
    ("label_city", "band", ["signed_to", "based_in"], "In which city is a record label that released {}'s music based?"),
    ("label_founder", "band", ["signed_to", "founded_by"], "Who founded a record label that released {}'s music?"),
    ("founder_band", "label", ["founded_by", "member_of"], "Which bands has a founder of {} been a member of?"),
    ("founder_scene", "label", ["founded_by", "member_of", "formed_in"], "In which cities were the bands of {}'s founders formed?"),
    ("band_label", "person", ["member_of", "signed_to"], "Which record labels have released music by bands {} was a member of?"),
    ("scene", "person", ["member_of", "formed_in"], "In which cities were the bands {} was a member of formed?"),
]


def main():
    (OUT / "docs").mkdir(parents=True, exist_ok=True)
    titles = sorted({t for c in CLUSTERS for t in c})
    pages = metadata(titles)
    sources, text_of = [], {}
    for title in titles:
        path, page = doc_path(title), pages[title]
        if not path.exists():
            path.write_text(f"# {short(title)}\n\n{excerpt(title)}\n")
        text_of[page["qid"]] = path.read_text().lower()
        sources.append(f"- `docs/{path.name}`: [{page['title']}](https://en.wikipedia.org/w/index.php?oldid={page['rev']})")

    wd, graph, frontier = Wikidata(), {}, set(text_of)
    for _ in range(4):  # one more level than the longest question path
        wd.load(frontier)
        found = set()
        for q in frontier:
            graph[q] = {rel: wd.values(q, p) for p, rel in PROPERTIES.items()}
            found.update(o for os in graph[q].values() for o in os)
        # Membership is often recorded on the band ("has part") instead.
        for band in list(wd.items):
            for person in wd.values(band, "P527"):
                if person in graph and band not in graph[person]["member_of"]:
                    graph[person]["member_of"].append(band)
        frontier = found - set(graph)

    def walk(qid, path, supported):
        """Every endpoint of a path; `supported` keeps hops some excerpt mentions."""
        ends = {qid: None}
        for rel in path:
            nxt = {}
            for q in ends:
                for o in graph.get(q, {}).get(rel, []):
                    names = wd.names(o)
                    # Either end's excerpt may state the hop.
                    hop_text = text_of.get(q, "") + "\n" + (
                        text_of.get(o, "") if q in text_of else "")
                    if supported and (q not in text_of or not any(
                            mentions(hop_text, n) for n in names)):
                        continue
                    nxt[o] = names
            ends = nxt
        return ends

    questions = []
    for i, (label, person, band) in enumerate(sorted(CLUSTERS)):
        roles = {"label": label, "person": person, "band": band}
        for rel, role, path, wording in TEMPLATES:
            title = roles[role]
            qid = pages[title]["qid"]
            expected = walk(qid, path, True)
            if not expected:
                continue  # the excerpts can't support an answer
            questions.append({
                "goal": f"{short(title).lower().replace(' ', '_')} {rel} ?a",
                "question": wording.format(short(title)),
                "split": "train" if i % 2 == 0 else "test",
                "cluster": label,
                # Answers the excerpts support; each is a list of accepted names.
                "expected": [{"?a": n[0], "aliases": sorted(set(n[1:]))} for n in expected.values()],
                # True per Wikidata, but not findable here: neither required nor wrong.
                "acceptable": sorted({n for q, ns in walk(qid, path, False).items()
                                      if q not in expected for n in ns}),
            })
    (OUT / "evals.json").write_text(json.dumps(questions, indent=1, ensure_ascii=False) + "\n")
    (OUT / "SOURCES.md").write_text(
        "# Sources\n\nExcerpts (roughly the first 5,000 characters, as plain text) of English Wikipedia\n"
        "articles, by their contributors, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).\n"
        "Answers in `evals.json` come from Wikidata (CC0).\n\n" + "\n".join(sources) + "\n")
    print("newest revision:", max(p["time"] for p in pages.values()))
    for s in ("train", "test"):
        qs = [q for q in questions if q["split"] == s]
        print(s, len(qs), "questions,", sum(len(q["expected"]) for q in qs), "answers")


main()
