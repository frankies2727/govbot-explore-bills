#!/usr/bin/env python3
"""Offline tests for build_search_files.py: python3 scripts/test_build_search_files.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_search_files as b  # noqa: E402

names = b.tag_names({"tags": [{"name": "housing"}, {"name": "education"}, {}, "labor"]})
assert names == ["housing", "education", "labor"], names

full = {"generated_at": "2026-12-08T06:29:16Z", "state": "il", "bills": [
    {"state": "il", "session": "104th", "id": "HB1", "title": "T", "sponsors": ["A B", "C D"],
     "tags": ["education", "unknown"], "latest_action": "2026-11-02T10:00:00"},
    {"state": "il", "session": "104th", "id": "HB2", "title": "U", "sponsors": [], "tags": []},
]}
f = b.search_file(full, names)
assert f["tags"] == names and f["generated_at"] == "2026-12-08T06:29:16Z"
assert f["bills"][0] == ["il", "104th", "HB1", "T", "A B, C D", [1], "2026-11-02"], f["bills"][0]
assert f["bills"][1][6] == "" and f["bills"][1][5] == [], "no date, no tags"
assert all(len(r) == 7 for r in f["bills"]), "Govbot's six columns, then the date"
# AI topics replace Govbot's tags for the bills the model has read (ids remapped by name).
import json, os, tempfile
with tempfile.TemporaryDirectory() as tmp:
    path = os.path.join(tmp, "il.json")
    json.dump({"tags": ["labor", "housing"], "bills": {"il~104th~HB2": [1, 0]}}, open(path, "w"))
    ai = b.ai_topics(path, names)
    assert ai == {"il~104th~HB2": [0, 2]}, ai
    f = b.search_file(full, names, ai)
    assert f["bills"][1][5] == [0, 2] and f["bills"][0][5] == [1], f["bills"]
    assert b.ai_topics(os.path.join(tmp, "missing.json"), names) == {}
print("ok - build_search_files: all assertions passed")
