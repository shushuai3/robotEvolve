#!/usr/bin/env python3
"""Check the JSON database for broken references and missing fields.

    python tools/validate.py

Exits non-zero if anything is wrong, so it can be wired into a pre-commit hook.
"""
import datetime as dt
import hashlib
import json
import os
import re
import sys

# Windows consoles default to a legacy code page (cp1252) that cannot encode
# characters like the "pi" in "Physical Intelligence"; without this, printing a
# lab or entry name raises UnicodeEncodeError.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
TODAY = dt.date.today()

# Kept identical to tools/generate.py — if one changes, change both.
HASH_EXCLUDED = ("added", "updated", "content_hash", "detailPath", "methods")


def content_hash(index_rec, detail_rec):
    payload = {
        "index": {k: v for k, v in index_rec.items() if k not in HASH_EXCLUDED},
        "detail": {k: v for k, v in detail_rec.items() if k not in HASH_EXCLUDED},
    }
    blob = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]

REQUIRED = ("id", "name", "cat", "year", "orgs", "license", "tagline", "detailPath")
DETAIL_REQUIRED = ("summary", "innovation")
LICENSES = {"open", "weights", "code", "closed"}
CONFIDENCE = {"high", "medium"}


def load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


# Demo and diagram keys that assets/js/demos.js knows how to mount.
LESSON_WIDGETS = {"vla", "chunking", "diffusion", "worldmodel", "ilrl", "sim2real", "humanvideo"}
# Inline story markup: {c:company-id|text}, {t:tech-id|text}, [n] citations.
STORY_REF = re.compile(r"\{([ct]):([^|}]+)\|[^}]*\}")
STORY_CITE = re.compile(r"\[(\d+)\]")


def check_company_story(lab_ids, tech_ids, cat_ids, method_ids, problems, warnings):
    """Company map, story chapters and Learn lessons (all optional files)."""
    paths = {n: os.path.join(DATA, n + ".json") for n in ("companies", "relations", "stories", "learn")}
    if not any(os.path.isfile(p) for p in paths.values()):
        return ""
    got = {}
    for name, p in paths.items():
        if not os.path.isfile(p):
            warnings.append("data/%s.json is missing" % name)
            continue
        try:
            got[name] = load(p)
        except Exception as e:                                   # noqa: BLE001
            problems.append("data/%s.json is not valid JSON (%s)" % (name, e))

    # companies: profiles for labs plus extra nodes (investors, parents, ...)
    comp = got.get("companies", {})
    kinds = {k["id"] for k in comp.get("kinds", [])}
    node_ids = set(lab_ids)
    seen = set()
    for c in comp.get("companies", []):
        cid = c.get("id")
        if not cid:
            problems.append("companies.json: entry without id")
            continue
        if cid in seen:
            problems.append("companies.json: duplicate id %s" % cid)
        seen.add(cid)
        node_ids.add(cid)
        if cid not in lab_ids and not c.get("name"):
            problems.append("company %s: not in labs.json, so it needs a name" % cid)
        if c.get("kind") and c["kind"] not in kinds:
            problems.append("company %s: kind %r is not in kinds" % (cid, c["kind"]))
        if c.get("story") and not c.get("sources"):
            problems.append("company %s: has a story but no sources" % cid)
        for s in c.get("sources", []):
            if not str(s).startswith("http"):
                problems.append("company %s: source is not a URL: %r" % (cid, s))
        if c.get("founded") and c["founded"] > TODAY.year:
            problems.append("company %s: founded in the future (%s)" % (cid, c["founded"]))
    for v in comp.get("default_kind", {}).values():
        if v not in kinds:
            problems.append("companies.json: default_kind maps to unknown kind %r" % v)

    # relations: typed, sourced, between known nodes, not in the future
    rel = got.get("relations", {})
    rtypes = {t["id"] for t in rel.get("types", [])}
    rids = set()
    medium = 0
    for r in rel.get("relations", []):
        rid = r.get("id", "<missing id>")
        if rid in rids:
            problems.append("relation %s: duplicate id" % rid)
        rids.add(rid)
        for end in ("from", "to"):
            if r.get(end) not in node_ids:
                problems.append("relation %s: %s %r is not a lab or company" % (rid, end, r.get(end)))
        if r.get("from") == r.get("to"):
            problems.append("relation %s: links a node to itself" % rid)
        if r.get("type") not in rtypes or r.get("type") == "research":
            problems.append("relation %s: type %r is not a hand-written relation type" % (rid, r.get("type")))
        if not str(r.get("source", "")).startswith("http"):
            problems.append("relation %s: every relation needs a source URL" % rid)
        if not r.get("summary"):
            problems.append("relation %s: missing summary" % rid)
        if r.get("confidence", "medium") not in CONFIDENCE:
            problems.append("relation %s: confidence %r not in %s" % (rid, r.get("confidence"), sorted(CONFIDENCE)))
        if r.get("confidence", "medium") != "high":
            medium += 1
        y, m = r.get("year"), r.get("month")
        if y is None and r.get("type") != "parent":
            warnings.append("relation %s: no year, so it shows at every point on the timeline" % rid)
        if y is not None and (y, m or 1) > (TODAY.year, TODAY.month):
            problems.append("relation %s: date %s-%s is in the future" % (rid, y, m or "?"))
        if m is not None and not 1 <= m <= 12:
            problems.append("relation %s: month %r out of range" % (rid, m))

    # stories: cast and inline links resolve, citations within the source list
    st = got.get("stories", {})
    story_ids = set()
    for s in st.get("stories", []):
        sid = s.get("id", "<missing id>")
        if sid in story_ids:
            problems.append("story %s: duplicate id" % sid)
        story_ids.add(sid)
        for f in ("title", "dek", "cast", "sections", "sources"):
            if not s.get(f):
                problems.append("story %s: missing %r" % (sid, f))
        for c in s.get("cast", []):
            if c not in node_ids:
                problems.append("story %s: cast %r is not a lab or company" % (sid, c))
        n_src = len(s.get("sources", []))
        for u in s.get("sources", []):
            if not str(u).startswith("http"):
                problems.append("story %s: source is not a URL: %r" % (sid, u))
        cited = set()
        for sec in s.get("sections", []):
            for para in sec.get("p", []):
                for kind, ref in STORY_REF.findall(para):
                    if kind == "c" and ref not in node_ids:
                        problems.append("story %s: {c:%s} is not a lab or company" % (sid, ref))
                    if kind == "t" and ref not in tech_ids:
                        problems.append("story %s: {t:%s} is not a technology" % (sid, ref))
                for n in STORY_CITE.findall(para):
                    n = int(n)
                    cited.add(n)
                    if not 1 <= n <= n_src:
                        problems.append("story %s: citation [%d] but only %d sources" % (sid, n, n_src))
        for n in range(1, n_src + 1):
            if n not in cited:
                warnings.append("story %s: source %d is never cited" % (sid, n))

    # lessons: link to real methods/categories, widgets exist
    le = got.get("learn", {})
    lesson_ids = set()
    for L in le.get("lessons", []):
        lid = L.get("id", "<missing id>")
        if lid in lesson_ids:
            problems.append("lesson %s: duplicate id" % lid)
        lesson_ids.add(lid)
        for f in ("title", "one", "sections"):
            if not L.get(f):
                problems.append("lesson %s: missing %r" % (lid, f))
        for m in L.get("methods", []):
            if m not in method_ids:
                problems.append("lesson %s: method %r is not in the methods vocabulary" % (lid, m))
        for c in L.get("cats", []):
            if c not in cat_ids:
                problems.append("lesson %s: category %r does not exist" % (lid, c))
        for key in ("demo", "diagram"):
            if L.get(key) and L[key] not in LESSON_WIDGETS:
                problems.append("lesson %s: %s %r is not defined in demos.js" % (lid, key, L[key]))

    return "%d companies & labs on the map, %d relations (%d not high-confidence), %d stories, %d lessons" % (
        len(node_ids), len(rids), medium, len(story_ids), len(lesson_ids))


def main():
    problems = []
    warnings = []

    index = load(os.path.join(DATA, "technologies.json"))
    labs = load(os.path.join(DATA, "labs.json"))

    techs = index["technologies"]
    cat_ids = {c["id"] for c in index["categories"]}
    facet_ids = {f["id"] for f in index.get("method_facets", [])}
    method_ids = set()
    for m in index.get("methods", []):
        if m.get("id") in method_ids:
            problems.append("duplicate method id: %s" % m.get("id"))
        method_ids.add(m.get("id"))
        if m.get("facet") not in facet_ids:
            problems.append("method %s: facet %r is not in method_facets" % (m.get("id"), m.get("facet")))
    lab_ids = {l["id"] for l in labs["labs"]}
    tech_ids = set()

    for t in techs:
        tid = t.get("id", "<missing id>")
        if tid in tech_ids:
            problems.append("duplicate id: %s" % tid)
        tech_ids.add(tid)
        for f in REQUIRED:
            if f not in t or t[f] in (None, ""):
                problems.append("%s: missing required field %r" % (tid, f))
        if t.get("cat") not in cat_ids:
            problems.append("%s: unknown category %r" % (tid, t.get("cat")))
        if t.get("license") not in LICENSES:
            problems.append("%s: license %r not in %s" % (tid, t.get("license"), sorted(LICENSES)))
        if t.get("confidence", "medium") not in CONFIDENCE:
            problems.append("%s: confidence %r not in %s" % (tid, t.get("confidence"), sorted(CONFIDENCE)))
        for o in t.get("orgs", []):
            if o not in lab_ids:
                problems.append("%s: org %r is not in labs.json" % (tid, o))
        if not t.get("orgs"):
            warnings.append("%s: no orgs listed" % tid)
        for m in t.get("methods", []):
            if m not in method_ids:
                problems.append("%s: method %r is not in the methods vocabulary" % (tid, m))
        if len(set(t.get("methods", []))) != len(t.get("methods", [])):
            problems.append("%s: duplicate entries in methods" % tid)

    for t in techs:
        tid = t["id"]
        for p in t.get("parents", []):
            if p not in tech_ids:
                problems.append("%s: parent %r does not exist" % (tid, p))
            if p == tid:
                problems.append("%s: is its own parent" % tid)
        for p in t.get("influences", []):
            if p not in tech_ids:
                problems.append("%s: influence %r does not exist" % (tid, p))

    # cycle detection over parent edges
    parents = {t["id"]: [p for p in t.get("parents", []) if p in tech_ids] for t in techs}
    WHITE, GREY, BLACK = 0, 1, 2
    color = {k: WHITE for k in parents}

    def walk(node, stack):
        color[node] = GREY
        for p in parents.get(node, []):
            if color.get(p) == GREY:
                problems.append("parent cycle: %s" % " -> ".join(stack + [node, p]))
            elif color.get(p) == WHITE:
                walk(p, stack + [node])
        color[node] = BLACK

    sys.setrecursionlimit(10000)
    for k in list(parents):
        if color[k] == WHITE:
            walk(k, [])

    # detail files
    on_disk = set()
    tech_dir = os.path.join(DATA, "tech")
    if os.path.isdir(tech_dir):
        on_disk = {f[:-5] for f in os.listdir(tech_dir) if f.endswith(".json")}

    for t in techs:
        tid = t["id"]
        # detailPath is relative to the site root, so it resolves the same way here as
        # it does in the browser — no base directory to remember or get wrong.
        rel = t.get("detailPath", "")
        expected = "data/tech/%s.json" % tid
        if rel and rel != expected:
            problems.append("%s: detailPath is %r, expected %r" % (tid, rel, expected))
        path = os.path.join(ROOT, rel.replace("/", os.sep))
        if not os.path.isfile(path):
            problems.append("%s: detail file missing: %s" % (tid, rel))
            continue
        try:
            d = load(path)
        except Exception as e:                                   # noqa: BLE001
            problems.append("%s: detail file is not valid JSON (%s)" % (tid, e))
            continue
        if d.get("id") != tid:
            problems.append("%s: detail file id is %r" % (tid, d.get("id")))
        for f in DETAIL_REQUIRED:
            if not d.get(f):
                problems.append("%s: detail file missing %r" % (tid, f))
        if len(d.get("summary", "")) < 80:
            warnings.append("%s: summary is very short" % tid)

        # Timestamp sanity. `updated` means "content last changed", so a future date
        # or added-after-updated means something wrote it wrong.
        added, updated = d.get("added"), d.get("updated")
        for label, val in (("added", added), ("updated", updated)):
            if not val:
                warnings.append("%s: detail file has no %r date" % (tid, label))
                continue
            try:
                when = dt.date.fromisoformat(val)
            except ValueError:
                problems.append("%s: %s is not an ISO date: %r" % (tid, label, val))
                continue
            if when > TODAY:
                problems.append("%s: %s is in the future (%s)" % (tid, label, val))
        if added and updated and added > updated:
            problems.append("%s: added (%s) is after updated (%s)" % (tid, added, updated))

        # A stale hash means the file was hand-edited without bumping `updated`.
        idx_rec = {k: v for k, v in t.items() if k not in HASH_EXCLUDED}
        det_rec = {k: v for k, v in d.items() if k not in HASH_EXCLUDED}
        if "content_hash" not in d:
            warnings.append("%s: no content_hash — run tools/generate.py to add one" % tid)
        elif content_hash(idx_rec, det_rec) != d["content_hash"]:
            warnings.append(
                "%s: content_hash is stale — the entry was edited without bumping "
                "`updated` (regenerate, or use tools/add_tech.py)" % tid)

    for orphan in sorted(on_disk - tech_ids):
        warnings.append("data/tech/%s.json has no entry in technologies.json" % orphan)

    for l in labs["labs"]:
        if l.get("priority") not in (1, 2, 3):
            problems.append("lab %s: priority must be 1, 2 or 3" % l.get("id"))
        for f in l.get("focus", []):
            if f not in cat_ids:
                problems.append("lab %s: focus %r is not a category" % (l["id"], f))

    unreferenced = sorted(lab_ids - {o for t in techs for o in t.get("orgs", [])})
    if unreferenced:
        warnings.append("labs with no technologies attributed: " + ", ".join(unreferenced))

    extra = check_company_story(lab_ids, tech_ids, cat_ids, method_ids, problems, warnings)

    print("%d technologies, %d labs, %d categories" % (len(techs), len(labs["labs"]), len(cat_ids)))
    if extra:
        print(extra)
    for w in warnings:
        print("  warn  %s" % w)
    if problems:
        print("\n%d PROBLEM(S):" % len(problems))
        for p in problems:
            print("  FAIL  %s" % p)
        return 1
    print("\nOK — database is consistent.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
