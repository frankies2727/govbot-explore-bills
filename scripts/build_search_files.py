#!/usr/bin/env python3
"""Write this site's own search files, with each bill's latest action date.

The search page reads one small file per place. Govbot publishes such files
(getgovbot.org/dashboard/bills/search/<state>.json), but their rows have no date,
so result cards couldn't say when a bill last moved. This runs in the Pages
workflow, just before upload: it downloads Govbot's full per-place bill files
(bills/<state>.json, the ones each state's catalog reads) once, on GitHub's
servers, and writes site/search/<state>.json in the same row shape plus the date:

  [state, session, id, title, sponsors, [tag ids], latest action date or ""]

The files are a build artifact (site/search/ is gitignored), rebuilt on every
publish. Fail-soft: a place that can't be downloaded gets no file, and the page
then reads Govbot's own search file for it (no dates); the run never fails.

  python3 scripts/build_search_files.py --out site/search
"""
import argparse
import json
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_ai_summaries import bill_key  # noqa: E402

GOVBOT = "https://getgovbot.org/dashboard/bills/"
UA = "govbot-explore-bills/1.0 (+https://github.com/frankies2727/govbot-explore-bills)"


def fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.load(r)


def tag_names(index):
    """Topic names in Govbot's order (the ids in each row point into this list)."""
    out = []
    for t in index.get("tags") or []:
        name = t.get("name") if isinstance(t, dict) else t
        if isinstance(name, str) and name:
            out.append(name)
    return out


def ai_topics(path, names):
    """{billKey: [tag ids]} from this repo's AI topics file (site/ai/topics/<code>.json), or {}."""
    try:
        doc = json.load(open(path))
    except (OSError, ValueError):
        return {}
    ids = {n: i for i, n in enumerate(names)}
    own = doc.get("tags") or []
    return {k: [ids[own[i]] for i in v if i < len(own) and own[i] in ids]
            for k, v in (doc.get("bills") or {}).items()}


def search_file(full, names, ai=None):
    """One place's search file from its full bill file; `ai` topics replace Govbot's tags."""
    ids = {n: i for i, n in enumerate(names)}
    ai = ai or {}
    rows = []
    for b in full.get("bills") or []:
        picked = ai.get(bill_key(b)) if b.get("state") else None
        sponsors = b.get("sponsors") or []
        rows.append([
            b.get("state") or "", b.get("session") or "", b.get("id") or "", b.get("title") or "",
            ", ".join(sponsors) if isinstance(sponsors, list) else str(sponsors),
            picked if picked is not None else [ids[t] for t in (b.get("tags") or []) if t in ids],
            str(b.get("latest_action") or "")[:10],
        ])
    return {"generated_at": full.get("generated_at"), "tags": names, "bills": rows}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--base", default=GOVBOT)
    ap.add_argument("--ai", default=os.path.join(os.path.dirname(__file__), "..", "site", "ai", "topics"),
                    help="folder of AI topic files (scripts/build_ai_summaries.py)")
    args = ap.parse_args(argv)
    try:
        index = fetch_json(args.base + "index.json")
    except (OSError, ValueError) as e:
        print(f"::warning::couldn't read Govbot's bill index ({e}); search uses Govbot's own files")
        return 0
    names = tag_names(index)
    codes = sorted(index.get("counts") or {})
    os.makedirs(args.out, exist_ok=True)

    def one(code):
        try:
            data = search_file(fetch_json(f"{args.base}{code}.json"), names,
                               ai_topics(os.path.join(args.ai, f"{code}.json"), names))
        except (OSError, ValueError) as e:
            return code, f"skipped ({e})"
        with open(os.path.join(args.out, f"{code}.json"), "w") as f:
            json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
        return code, len(data["bills"])

    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(one, codes))
    built = [c for c, n in results if isinstance(n, int)]
    print(f"search files: {len(built)} of {len(codes)} places, {sum(n for _, n in results if isinstance(n, int)):,} bills")
    for code, n in results:
        if not isinstance(n, int):
            print(f"::warning::search file for {code} {n}; the page reads Govbot's (no dates) for it")
    return 0


if __name__ == "__main__":
    sys.exit(main())
