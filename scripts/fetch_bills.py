#!/usr/bin/env python3
"""Download Govbot's published bill list for the states this site summarizes and write
one file in the shape the summary builders read ({"bills": [...]}).

Govbot (chihacknight/govbot) builds the bill data every 12 hours and publishes one file
per jurisdiction at chihacknight.github.io/govbot/dashboard/bills/<state>.json. The
builders only need each bill's state, session and id (they read the bill's own record
from the govbot-data repos), so a few states' files stand in for Govbot's 75 MB data.json.

  python3 scripts/fetch_bills.py --states il,mi,tn,id,la --out bills.json

Fail-soft per state: one that can't be downloaded is left out (the builders then attempt
nothing new for it this run); the run fails only if none came through.
"""
import argparse
import json
import sys
import urllib.request

GOVBOT = "https://chihacknight.github.io/govbot/dashboard/bills/"
UA = "govbot-explore-bills/1.0 (+https://github.com/frankies2727/govbot-explore-bills)"


def fetch(state, base=GOVBOT):
    req = urllib.request.Request(f"{base}{state}.json", headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r).get("bills") or []


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--states", required=True, help="comma-separated codes, e.g. il,mi,tn")
    ap.add_argument("--out", required=True)
    args = ap.parse_args(argv)
    bills, got = [], 0
    for st in [s.strip() for s in args.states.split(",") if s.strip()]:
        try:
            rows = fetch(st)
        except (OSError, ValueError) as e:
            print(f"::warning::couldn't download Govbot's {st} bills ({e}); skipped this run")
            continue
        got += 1
        bills.extend(rows)
        print(f"{st}: {len(rows)} bills")
    if not got:
        print("::error::no state's bills could be downloaded")
        return 1
    with open(args.out, "w") as f:
        json.dump({"bills": bills}, f)
    return 0


if __name__ == "__main__":
    sys.exit(main())
