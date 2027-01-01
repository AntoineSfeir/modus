#!/usr/bin/env python3
"""Turn Heath's translation of Euclid's Elements, Book I, into plain text.

Keeps the statements and proofs with their citations, and leaves out Heath's
commentary. Nothing is added or corrected.

    curl -L -o elements.xml https://raw.githubusercontent.com/PerseusDL/canonical-greekLit/abf9c22e02b442ce99b4b037685700e69a2a34b8/data/tlg1799/tlg001/tlg1799.tlg001.perseus-eng2.xml
    python3 scripts/build-euclid.py elements.xml corpus/euclid/book-1.elements
"""
import hashlib, re, sys
import xml.etree.ElementTree as ET

SHA256 = "78e9fabcb038807c66e744e9abf12e4d74485289cdaa6dcfc12152ad32136029"
T = "{http://www.tei-c.org/ns/1.0}"
KINDS = {"def": "Definition", "post": "Postulate", "comm_not": "Common Notion", "prop": "Proposition"}

raw = open(sys.argv[1], "rb").read()
if hashlib.sha256(raw).hexdigest() != SHA256:
    sys.exit("That isn't the version of the text this was written for.")
book = next(d for d in ET.fromstring(raw).iter(T + "div") if d.get("subtype") == "book" and d.get("n") == "1")


def words(node):
    """The text of a node, without labels, headings, or commentary."""
    if node.tag in (T + "note", T + "head", T + "label", T + "figure"):
        return ""
    return (node.text or "") + "".join(words(c) + (" " if c.tag in (T + "lb", T + "pb") else "") + (c.tail or "") for c in node)


def tidy(s):
    return re.sub(r"\s+([,.;:])", r"\1", re.sub(r"\s+", " ", s)).strip()


out = [
    "# Euclid's Elements, Book I",
    "",
    "Translated by Thomas L. Heath (1908). Digital text by the Perseus Digital Library,",
    "https://www.perseus.tufts.edu/, CC BY-SA 4.0. Commentary left out.",
]
for section in book.findall(T + "div"):
    for item in section.findall(T + "div"):
        paragraphs = [tidy(words(p)) for p in item if p.tag != T + "note"]
        number = item.get("n")
        if section.get("n") == "comm_not":
            # Heath renumbered these, and his citations use his own numbers.
            number = re.search(r"\d+", "".join(item.find(T + "head").itertext()))[0]
        out += ["", f"## {KINDS[section.get('n')]} {number}", ""]
        for i, p in enumerate(filter(None, paragraphs)):
            # The Greek numbering printed before each statement.
            out.append(re.sub(r"^(\d+\.? |\[\d+\] )+", "", p) if i == 0 else p)
open(sys.argv[2], "w", encoding="utf8").write("\n".join(out) + "\n")
