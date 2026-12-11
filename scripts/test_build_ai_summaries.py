#!/usr/bin/env python3
"""Offline tests for build_ai_summaries.py (no model, no network)."""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_ai_summaries as m  # noqa: E402

TAGS = [{"name": "housing", "description": "Housing"}, {"name": "education", "description": "Schools"}]
B = {"state": "tx", "session": "90R", "id": "HR 32", "title": "Recognizing pastors.", "latest_action": "2027-01-20"}


def test_bill_key_matches_the_page():
    assert m.bill_key(B) == "tx~90R~HR%2032"
    assert m.bill_dir(B).endswith("/sessions/90R/bills/HR32")


def test_guard_keeps_only_facts_in_the_source():
    src = "Designates October 10, 2027, as Pastor Appreciation Day in Texas."
    assert m.check_summary("Honors pastors by naming October 10, 2027, Pastor Appreciation Day.", src, B) is None
    assert m.check_summary("Honors pastors every October.", "Recognizing pastors.", B) == "October not in source"
    assert "number 500" in m.check_summary("Raises the fine to 500 dollars.", "a fine of $250", B)
    assert "name Austin" in m.check_summary("Honors pastors in Austin.", src, B)
    assert m.check_summary("Honors Texas's pastors.", "pastors", B) is None   # the bill's own state
    assert m.check_summary("", src, B) == "empty"


def test_source_prefers_official_words_then_text_then_title():
    long_abs = {"abstracts": [{"abstract": "This bill would require schools to offer free breakfast to every student."}]}
    official = ("synopsis", "Amends the School Code to require free breakfast for all students in public schools.")
    assert m.source_for(B, long_abs, None, official)[0] == "synopsis"
    assert m.source_for(B, long_abs, "x" * 300, None)[0] == "abstract"
    raw = "Title: \nSource: versions\n" + "=" * 80 + "\n﻿AN ACT relating to  schools. " + "Sec. 1. " * 40
    kind, text = m.source_for(B, {}, raw, None)
    assert kind == "text" and text.startswith("AN ACT relating to schools.")
    assert m.source_for(B, {}, None, None) == ("title", "")


def test_text_file_follows_the_latest_version():
    names = ["1236_Introduced_extracted.txt", "1236_Engrossed_extracted.txt"]
    assert m.pick_text_file(names, [{"note": "Introduced"}, {"note": "Engrossed"}]) == "1236_Engrossed_extracted.txt"
    assert m.pick_text_file(["a.htm"], []) is None


def test_rejected_summary_is_retried_then_dropped_but_topics_kept():
    answers = [("Honors pastors in Austin.", ["education"]), ("Honors pastors in Dallas.", ["education"])]
    ask = lambda *a: answers.pop(0)
    assert m.summarize(B, "title", "", TAGS, "sys", 10, ask=ask) == ("", ["education"])
    answers = [("Honors pastors in Austin.", []), ("Honors pastors.", ["education"])]
    assert m.summarize(B, "title", "", TAGS, "sys", 10, ask=ask) == ("Honors pastors.", ["education"])


def test_todo_skips_done_bills_and_redoes_newer_ones():
    other = dict(B, id="HB 1", latest_action="2027-02-01")
    done = {m.bill_key(B): ["x", "title", "2027-01-20"], m.bill_key(other): ["y", "text", "2027-01-15"]}
    assert [b["id"] for b in m.todo([B, other], done, 0, 1)] == ["HB 1"]
    shards = [len(m.todo([B, other], {}, i, 3)) for i in range(3)]
    assert sum(shards) == 2


def test_merge_writes_summaries_and_topics():
    with tempfile.TemporaryDirectory() as tmp:
        m.SITE = tmp
        part = os.path.join(tmp, "p.json")
        json.dump({"model": m.MODEL, "prompt": m.PROMPT_VERSION, "tags": ["housing", "education"],
                   "bills": {m.bill_key(B): {"state": "tx", "s": "Honors pastors.", "k": "text",
                                             "d": "2027-01-20", "t": ["education"]}}}, open(part, "w"))
        m.main(["merge", part])
        summ = json.load(open(os.path.join(tmp, "ai", "tx.json")))
        assert summ["bills"][m.bill_key(B)] == ["Honors pastors.", "text", "2027-01-20"]
        top = json.load(open(os.path.join(tmp, "ai", "topics", "tx.json")))
        assert top == {"tags": ["housing", "education"], "bills": {m.bill_key(B): [1]}}


SNAP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "__snapshots__", "ai")


def snap(name):
    return open(os.path.join(SNAP, name), encoding="utf-8").read()


def test_california_saved_page_starts_at_the_bill_not_the_menus():
    t = m.clean_text(snap("ca_AB10_billnav_extracted.txt"))
    assert t.startswith("CALIFORNIA LEGISLATURE"), t[:80]
    assert "skip to content" not in t


def test_california_bulk_download_text():
    v = m.parse_ca_versions(snap("ca_bill_version_tbl.dat"))
    assert v["202720280AB43"][2] == "BILL_VERSION_TBL_37.lob", v
    assert m.ca_bill_id({"session": "20272028", "id": "AB43"}) == "202720280AB43"
    t = m.ca_xml_text(snap("ca_AB43_version.xml"))
    assert t.startswith("Introduced by Assembly Member Calderon"), t[:80]
    assert "data centers" in t and "<" not in t
    kind, src = m.source_for({"state": "ca", "id": "AB43", "title": "Data centers."}, {}, t, None)
    assert kind == "text" and "tax incentives" in src


def test_chicago_legislation_pdf_is_picked():
    matter = json.loads(snap("chi_matter.json"))
    assert m.chi_matter_id("https://chicityclerkelms.chicago.gov/Matter/?matterId=" + matter["matterId"]) == matter["matterId"]
    assert m.chi_pick_attachment(matter).endswith(".pdf")
    two = {"attachments": [{"path": "https://x/a.pdf", "attachmentType": "Committee Letter"},
                           {"path": "https://x/b.pdf", "attachmentType": "Legislation"}]}
    assert m.chi_pick_attachment(two) == "https://x/b.pdf"
    assert m.chi_pick_attachment({"attachments": None}) is None
    assert m.chi_matter_id("https://example.com/") is None


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("ok - build_ai_summaries: all assertions passed")
