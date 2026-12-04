"""Which govbot data repo holds a state's session.

Govbot publishes the map in its bill index (chihacknight.github.io/govbot/dashboard/bills/index.json,
`repos`: {state: {"repo": its repo for every other session, "sessions": {session: its own repo}}},
built from Govbot's actions/pipeline-manager/jurisdictions.yml). The page reads the same map.
Read once per run; if the index can't be reached, repo_for returns None and the builders fall
back to the state's old `govbot-data/<st>-legislation` repo.
"""
import json
import urllib.request
from functools import lru_cache

INDEX = "https://chihacknight.github.io/govbot/dashboard/bills/index.json"
UA = "govbot-explore-bills/1.0 (+https://github.com/frankies2727/govbot-explore-bills)"


@lru_cache(maxsize=None)
def repo_map(url=INDEX):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r).get("repos") or {}
    except (OSError, ValueError) as e:
        print(f"::warning::couldn't read Govbot's repo map ({e}); using each state's old repo")
        return {}


def repo_for(state, session, repos=None):
    """owner/name of the data repo holding `state`'s `session`, or None for an unknown state."""
    entry = (repo_map() if repos is None else repos).get(state)
    if entry is None:
        return None
    return (entry.get("sessions") or {}).get(str(session), entry.get("repo"))
