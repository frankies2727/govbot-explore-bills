#!/usr/bin/env python3
"""Plain-language AI summaries and topics for every bill, from a free local model.

A local model (Ollama, default qwen3:8b, run on GitHub's free runners; no API key, no cost)
reads each bill's own words and writes:
  * a 1-2 sentence summary in everyday English, shown on the bill's card labelled
    "AI summary", with what it was based on;
  * the bill's topics, picked from Govbot's topic list (bills/index.json `tags`), which the
    page uses in place of Govbot's keyword tags.

What the model reads, best first (`source_for`): Illinois' official synopsis or another
official summary this repo already stores, the record's official abstract, the start of the
bill's own text (the `files/*_extracted.txt` Govbot keeps next to each bill), else the title.

Never invent: `check_summary` throws a summary away when it has a number, month, day or name
that isn't in what the model read. A thrown-away summary is stored as "" (topics are kept,
since they can only come from Govbot's list).

Files (billKey = Govbot's GB.billKey, see bill_key):
  site/ai/<state>.json         {"model", "prompt", "bills": {key: [summary, based_on, date]}}
  site/ai/topics/<state>.json  {"tags": [names], "bills": {key: [tag indexes]}}
`date` is the bill's latest action when it was read; a newer action makes the bill be read
again (an amendment can change it).

Work is split so several free runners share it, newest bills first:
  python3 scripts/build_ai_summaries.py work --shard 0 --shards 4 --minutes 320 --out part0.json
  python3 scripts/build_ai_summaries.py merge part*.json      # writes site/ai/
Fail-soft: a bill whose text or model call fails is left out and tried again next run.
"""
import argparse
import collections
import concurrent.futures as cf
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from data_repos import repo_for  # noqa: E402

GOVBOT = "https://getgovbot.org/dashboard/bills/"
UA = "govbot-explore-bills/1.0 (+https://github.com/frankies2727/govbot-explore-bills)"
OLLAMA = os.environ.get("OLLAMA_URL", "http://localhost:11434/api/chat")
MODEL = os.environ.get("LLM_MODEL", "qwen3:8b")
PROMPT_VERSION = 1           # bump when the prompt changes; older entries are redone
TEXT_CHARS = 4000            # how much of a bill's own text the model reads
SITE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "site")

MONTHS = ("january february march april may june july august september october november "
          "december monday tuesday wednesday thursday friday saturday sunday").split()
STATE_NAMES = {
    "al": "Alabama", "ak": "Alaska", "az": "Arizona", "ar": "Arkansas", "ca": "California",
    "co": "Colorado", "ct": "Connecticut", "de": "Delaware", "fl": "Florida", "ga": "Georgia",
    "hi": "Hawaii", "id": "Idaho", "il": "Illinois", "in": "Indiana", "ia": "Iowa", "ks": "Kansas",
    "ky": "Kentucky", "la": "Louisiana", "me": "Maine", "md": "Maryland", "ma": "Massachusetts",
    "mi": "Michigan", "mn": "Minnesota", "ms": "Mississippi", "mo": "Missouri", "mt": "Montana",
    "ne": "Nebraska", "nv": "Nevada", "nh": "New Hampshire", "nj": "New Jersey", "nm": "New Mexico",
    "ny": "New York", "nc": "North Carolina", "nd": "North Dakota", "oh": "Ohio", "ok": "Oklahoma",
    "or": "Oregon", "pa": "Pennsylvania", "ri": "Rhode Island", "sc": "South Carolina",
    "sd": "South Dakota", "tn": "Tennessee", "tx": "Texas", "ut": "Utah", "vt": "Vermont",
    "va": "Virginia", "wa": "Washington", "wv": "West Virginia", "wi": "Wisconsin", "wy": "Wyoming",
    "dc": "District of Columbia", "pr": "Puerto Rico", "gu": "Guam", "vi": "Virgin Islands",
    "mp": "Northern Mariana Islands", "usa": "United States", "chi": "Chicago",
}
# Capitalised words a summary may use without the source spelling them out.
COMMON_CAPS = set("""a an the this that these it its if in on of for to by and or but with
without as at from bill bills act law laws state states county city court courts
house senate assembly legislature congress governor government federal public i
u.s. us american americans english allows adds bans changes creates ends gives honors
lets limits lowers makes moves raises recognizes removes renames repeals requires sets
updates celebrates expands extends funds names protects provides restricts stops urges
calls asks declares designates establishes increases reduces expresses supports
""".split())

BASED_ON = {"synopsis": "the official synopsis", "summary": "the official summary",
            "abstract": "the official abstract", "text": "the bill's text", "title": "the bill's title"}


def bill_key(b):
    q = lambda s: urllib.parse.quote(str(s), safe="-_.!~*'()")  # encodeURIComponent
    return f"{q(b['state'])}~{q(b['session'])}~{q(b['id'])}"


def shard_of(key, shards):
    return zlib.crc32(key.encode()) % shards


# --------------------------------------------------------------------------- prompt
def system_prompt(tags):
    topics = "\n".join(f"- {t['name']}: {t['description']}" for t in tags)
    return (
        "You explain U.S. bills to ordinary people. Reply in JSON with \"summary\" and \"topics\".\n"
        "summary: 1 or 2 short sentences in plain everyday English (8th-grade reading level) saying "
        "what the bill would do. Start with a verb such as Raises, Creates, Requires, Bans, Changes, "
        "Honors. No legal jargon, no bill number, no section numbers.\n"
        "Use ONLY facts stated in the bill information. Never add a number, date, month, name, "
        "place, amount, reason or effect that is not written there. When you only have a title, "
        "restate just what the title says in plainer words; do not guess details or purpose. "
        "Expand an abbreviation only when you are certain of it (CRIM PRO = criminal procedure).\n"
        "topics: the topics from this list that the bill is mainly about, 0 to 3, most important "
        "first. Judge by what the bill is about and who it affects, not by the legal tool it "
        "uses (a new penalty, fee or agency duty). Pick a topic only when the bill itself is about "
        "it; budget & taxes only when it is about public money or taxes. Give none for "
        "ceremonial resolutions, memorials and bills that fit no topic.\n" + topics)


def user_prompt(b, kind, text):
    lines = [f"Bill: {b['id']} ({STATE_NAMES.get(b['state'], b['state'].upper())})",
             f"Title: {b.get('title') or ''}"]
    if kind != "title":
        label = {"synopsis": "Official synopsis", "summary": "Official summary",
                 "abstract": "Official abstract", "text": "Start of the bill's text"}[kind]
        lines.append(f"{label}: {text}")
    return "\n".join(lines)


# --------------------------------------------------------------------------- source text
def clean_text(raw):
    """Govbot's extracted text, minus its header block and any saved site menus."""
    if "=" * 20 in raw:
        raw = raw.split("=" * 20, 1)[1].lstrip("=")
    # California's saved web pages begin with leginfo's menus; the bill starts at this marker.
    if "#DOCUMENTBill Start" in raw:
        raw = raw.split("#DOCUMENTBill Start", 1)[1]
    raw = raw.replace("﻿", "").replace("ï»¿", "")
    return re.sub(r"\s+", " ", raw).strip()


def pick_text_file(names, versions):
    """The extracted text of the bill's latest version, from its files/ listing."""
    txt = [n for n in names if n.endswith("_extracted.txt")]
    if not txt:
        return None
    for v in reversed(versions or []):
        slug = re.sub(r"[^a-z0-9]+", "_", (v.get("note") or "").lower()).strip("_")
        for n in txt:
            if slug and slug in n.lower():
                return n
    return sorted(txt)[-1]


def source_for(b, meta, text_raw, official):
    """(kind, text): the best official words the model can read for this bill."""
    if official:
        kind, s = official
        if len(s.strip()) >= 60:
            return kind, s.strip()[:TEXT_CHARS]
    abs_ = [a.get("abstract") for a in (meta or {}).get("abstracts") or [] if a.get("abstract")]
    if abs_ and len(abs_[0].strip()) >= 60:
        return "abstract", re.sub(r"\s+", " ", abs_[0]).strip()[:TEXT_CHARS]
    if text_raw:
        t = clean_text(text_raw)
        if len(t) >= 200:
            return "text", t[:TEXT_CHARS]
    return "title", ""


# --------------------------------------------------------------------------- guard
def _norm(s):
    return re.sub(r"[^a-z0-9.]+", " ", s.lower())


def check_summary(summary, source, b):
    """Why `summary` must be thrown away, or None when every checkable fact is in the source."""
    s = (summary or "").strip()
    if not s:
        return "empty"
    if len(s) > 500:
        return "too long"
    src = _norm(source + " " + (b.get("title") or "") + " " + STATE_NAMES.get(b["state"], ""))
    src_nums = set(re.findall(r"\d+(?:\.\d+)?", src.replace(",", "")))
    for n in re.findall(r"\d+(?:\.\d+)?", s.replace(",", "")):
        if n not in src_nums:
            return f"number {n} not in source"
    words = set(src.split())
    for w in re.findall(r"[A-Za-z]+", s):
        lw = w.lower()
        if lw in MONTHS and lw not in words:
            return f"{w} not in source"
    # Names: a capitalised word that doesn't start a sentence must appear in the source.
    for sentence in re.split(r"(?<=[.!?])\s+", s):
        for w in re.findall(r"[A-Za-z][A-Za-z'’-]*", sentence)[1:]:
            lw = re.sub(r"['’]s?$", "", w.lower())
            if not w[0].isupper() or lw in COMMON_CAPS or lw in words or lw.rstrip("s") in words:
                continue
            return f"name {w} not in source"
    return None


# --------------------------------------------------------------------------- model
def ask_model(system, user, tags, timeout):
    schema = {"type": "object", "properties": {
        "summary": {"type": "string"},
        "topics": {"type": "array", "items": {"type": "string", "enum": [t["name"] for t in tags]}}},
        "required": ["summary", "topics"]}
    body = {"model": MODEL, "stream": False, "format": schema, "think": False,
            "keep_alive": "30m", "options": {"temperature": 0, "num_ctx": 4096},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
    if not MODEL.startswith("qwen3"):
        body.pop("think")
    req = urllib.request.Request(OLLAMA, json.dumps(body).encode(),
                                 {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        out = json.loads(json.load(r)["message"]["content"])
    names = {t["name"] for t in tags}
    topics = []
    for t in out.get("topics") or []:
        if t in names and t not in topics:
            topics.append(t)
    return (out.get("summary") or "").strip(), topics[:3]


def summarize(b, kind, text, tags, system, timeout, ask=ask_model):
    """(summary or "", topics): one retry when the guard rejects the first answer."""
    user = user_prompt(b, kind, text)
    summary, topics = ask(system, user, tags, timeout)
    why = check_summary(summary, text, b)
    if why:
        summary2, topics2 = ask(system, user + f"\n\nYour last answer was rejected ({why}). "
                                "Use only words and facts from the bill information above.",
                                tags, timeout)
        if not check_summary(summary2, text, b):
            return summary2, topics2 or topics
        print(f"  rejected {b['state']} {b['id']}: {why}")
        return "", topics
    return summary, topics


# --------------------------------------------------------------------------- data access
def get_json(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def get_text(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def bill_dir(b):
    """The bill's folder in its data repo (the id without spaces, as the page's billDirId)."""
    bid = re.sub(r"\s+", "", b["id"])
    return f"country:us/state:{b['state']}/sessions/{b['session']}/bills/{bid}"


def raw_url(repo, path):
    return f"https://raw.githubusercontent.com/{repo}/main/" + urllib.parse.quote(path)


class RepoFiles:
    """Lists each data repo's files once (a tree-only clone, no file contents)."""

    def __init__(self, workdir):
        self.workdir, self.trees, self.lock = workdir, {}, threading.Lock()

    def files(self, repo):
        with self.lock:  # one clone per repo, even with several fetch threads asking
            return self._files(repo)

    def _files(self, repo):
        if repo not in self.trees:
            dest = os.path.join(self.workdir, repo.replace("/", "__"))
            names = {}
            try:
                if not os.path.isdir(dest):
                    subprocess.run(["git", "clone", "-q", "--depth", "1", "--filter=blob:none",
                                    "--no-checkout", f"https://github.com/{repo}", dest],
                                   check=True, timeout=1200)
                out = subprocess.run(["git", "-C", dest, "ls-tree", "-r", "--name-only", "HEAD"],
                                     check=True, capture_output=True, text=True, timeout=600).stdout
                for p in out.splitlines():
                    d, _, n = p.rpartition("/files/")
                    if n and n.endswith("_extracted.txt"):
                        names.setdefault(d, []).append(n)
            except (subprocess.SubprocessError, OSError) as e:
                print(f"::warning::couldn't list {repo} ({e}); its bills use title/abstract only")
                names = None
            self.trees[repo] = names
        return self.trees[repo]


def read_bill(b, repos, repo_files, ca_texts=None):
    """(metadata or None, text or None) for one bill; None parts are fetch failures."""
    if b["state"] == "chi":
        return None, chi_text(b)
    repo = repo_for(b["state"], b["session"], repos) or f"govbot-data/{b['state']}-legislation"
    d = bill_dir(b)
    meta = get_json(raw_url(repo, d + "/metadata.json"), timeout=30)
    listing = repo_files.files(repo)
    name = pick_text_file((listing or {}).get(d, []), meta.get("versions"))
    text = get_text(raw_url(repo, f"{d}/files/{name}"), timeout=30) if name else None
    if not text and b["state"] == "ca" and ca_texts is not None:
        text = ca_texts.get(b)
    return meta, text


# --------------------------------------------------------------------------- Chicago
CHI_API = "https://api.chicityclerkelms.chicago.gov/matter/"


def chi_matter_id(url):
    m = re.search(r"matterId=([0-9A-Fa-f-]{36})", url or "")
    return m.group(1) if m else None


def chi_pick_attachment(matter):
    """The matter's own legislation PDF from the City Clerk's record, else its first PDF."""
    pdfs = [a for a in (matter or {}).get("attachments") or []
            if str(a.get("path") or "").lower().endswith(".pdf")]
    for a in pdfs:
        if (a.get("attachmentType") or "").lower() == "legislation":
            return a["path"]
    return pdfs[0]["path"] if pdfs else None


def pdf_to_text(data):
    with tempfile.NamedTemporaryFile(suffix=".pdf") as f:
        f.write(data)
        f.flush()
        return subprocess.run(["pdftotext", "-layout", f.name, "-"], check=True,
                              capture_output=True, timeout=120).stdout.decode("utf-8", "replace")


def chi_text(b):
    """A Chicago matter's text, from the legislation PDF the City Clerk publishes with it."""
    mid = chi_matter_id(b.get("url"))
    if not mid:
        return None
    path = chi_pick_attachment(get_json(CHI_API + mid, timeout=30))
    if not path:
        return None
    req = urllib.request.Request(path, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return pdf_to_text(r.read())


# --------------------------------------------------------------------------- California
# leginfo.legislature.ca.gov answers automated requests with a Cloudflare check, so new bills'
# text can't be saved from it. The Legislature publishes the same text as open bulk downloads
# (downloads.leginfo.legislature.ca.gov): pubinfo_<year>.zip for the session (rebuilt weekly)
# and pubinfo_daily_<Day>.zip for each of the last seven days. BILL_VERSION_TBL.dat lists each
# version; its text is the BILL_VERSION_TBL_<n>.lob file it names.
CA_DOWNLOADS = "https://downloads.leginfo.legislature.ca.gov/"
CA_MAX_ZIP = 500 * 1024 * 1024   # an old session's zip is 1.2 GB; only read the current ones


def parse_ca_versions(dat):
    """{bill_id: (date, -version_num, lob file)} from BILL_VERSION_TBL.dat, latest version kept."""
    out = {}
    for line in dat.splitlines():
        f = [x.strip("`") for x in line.split("\t")]
        if len(f) < 15 or not f[14].endswith(".lob"):
            continue
        try:
            rank = (f[3], -int(f[2]))
        except ValueError:
            continue
        if f[1] not in out or rank > out[f[1]][:2]:
            out[f[1]] = (rank[0], rank[1], f[14])
    return out


def ca_xml_text(xml):
    """Plain text of a bill version's XML, starting at "Introduced by" when it can."""
    import html
    t = html.unescape(re.sub(r"<[^>]+>", " ", xml))
    t = re.sub(r"\s+", " ", t).strip()
    i = t.find("Introduced by")
    return t[i:] if i > 0 else t


def ca_bill_id(b):
    """leginfo's bill id: session, "0", then the number without spaces (202720280AB10)."""
    return str(b["session"]) + "0" + re.sub(r"\s+", "", b["id"])


class CaTexts:
    """California bill text from the Legislature's bulk downloads, loaded once per session."""

    def __init__(self, workdir):
        self.workdir, self.lock, self.loaded = workdir, threading.Lock(), {}

    def _zip(self, name):
        import zipfile
        url = CA_DOWNLOADS + name
        try:
            head = urllib.request.urlopen(urllib.request.Request(url, method="HEAD",
                                          headers={"User-Agent": UA}), timeout=60)
            if int(head.headers.get("Content-Length") or 0) > CA_MAX_ZIP:
                return None
            path = os.path.join(self.workdir, name)
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=900) as r, open(path, "wb") as f:
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            return zipfile.ZipFile(path)
        except (OSError, ValueError) as e:
            print(f"  California download {name} failed ({e})")
            return None

    def _load(self, year):
        # Session zip first, then the daily ones, so a newer version wins.
        best = {}
        names = [f"pubinfo_{year}.zip"] + [f"pubinfo_daily_{d}.zip" for d in
                                           ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")]
        for name in names:
            z = self._zip(name)
            if not z or "BILL_VERSION_TBL.dat" not in z.namelist():
                continue
            for bid, (date, rank, lob) in parse_ca_versions(
                    z.read("BILL_VERSION_TBL.dat").decode("utf-8", "replace")).items():
                if bid not in best or (date, rank) >= best[bid][:2]:
                    best[bid] = (date, rank, z, lob)
        print(f"  California {year}: text for {len(best)} bills from the bulk downloads")
        return best

    def get(self, b):
        year = str(b["session"])[:4]
        with self.lock:
            if year not in self.loaded:
                self.loaded[year] = self._load(year)
            e = self.loaded[year].get(ca_bill_id(b))
            if not e or e[3] not in e[2].namelist():
                return None
            return ca_xml_text(e[2].read(e[3]).decode("utf-8", "replace"))


def load_official():
    """Summaries this repo already stores: {billKey: (kind, text)}."""
    out = {}
    try:
        for k, v in json.load(open(os.path.join(SITE, "il_summaries.json"))).items():
            if v:
                out[k] = ("synopsis", v)
    except (OSError, ValueError):
        pass
    d = os.path.join(SITE, "summaries")
    for f in os.listdir(d) if os.path.isdir(d) else []:
        try:
            for k, v in json.load(open(os.path.join(d, f))).items():
                if v and v[0]:
                    out[k] = ("summary", v[0])
        except (OSError, ValueError):
            pass
    return out


def load_done(state):
    try:
        d = json.load(open(os.path.join(SITE, "ai", f"{state}.json")))
        if d.get("prompt") != PROMPT_VERSION or d.get("model") != MODEL:
            return {}
        return d.get("bills") or {}
    except (OSError, ValueError):
        return {}


def todo(bills, done, shard, shards):
    """This shard's bills to read, newest latest action first."""
    out = []
    for b in bills:
        k = bill_key(b)
        if shard_of(k, shards) != shard:
            continue
        e = done.get(k)
        if e and (e[2] or "") >= (b.get("latest_action") or ""):
            continue
        out.append(b)
    out.sort(key=lambda b: (b.get("latest_action") or "", b["state"], b["id"]), reverse=True)
    return out


# --------------------------------------------------------------------------- commands
def cmd_work(args):
    deadline = time.time() + args.minutes * 60
    index = get_json(GOVBOT + "index.json")
    tags, repos = index.get("tags") or [], index.get("repos") or {}
    states = (args.states.split(",") if args.states
              else [s["code"] for s in index.get("states") or []])
    system = system_prompt(tags)
    official = load_official()
    work = []
    for st in states:
        try:
            bills = get_json(GOVBOT + f"{st}.json").get("bills") or []
        except (OSError, ValueError) as e:
            print(f"::warning::couldn't download {st} bills ({e})")
            continue
        work += todo(bills, load_done(st), args.shard, args.shards)
    work.sort(key=lambda b: b.get("latest_action") or "", reverse=True)
    if args.cap:
        work = work[:args.cap]
    print(f"shard {args.shard}/{args.shards}: {len(work)} bills to read")
    results, n_ok, n_fail = {}, 0, 0
    with tempfile.TemporaryDirectory() as tmp, cf.ThreadPoolExecutor(6) as pool:
        repo_files, ca_texts = RepoFiles(tmp), CaTexts(tmp)
        # Fetch a few bills ahead of the model so it never waits on the network.
        queue, window = iter(work), collections.deque()

        def fill():
            while len(window) < 12:
                b = next(queue, None)
                if b is None:
                    return
                window.append((b, pool.submit(read_bill, b, repos, repo_files, ca_texts)))

        fill()
        while window:
            b, fut = window.popleft()
            fill()
            left = deadline - time.time()
            if left < 60:
                print("time's up; the rest wait for the next run")
                break
            try:
                meta, text = fut.result()
            except Exception as e:  # noqa: BLE001 - any fetch failure: try next run
                n_fail += 1
                print(f"  skip {b['state']} {b['id']}: {e}")
                continue
            kind, src = source_for(b, meta, text, official.get(bill_key(b)))
            try:
                summary, topics = summarize(b, kind, src, tags, system, timeout=min(600, left - 30))
            except Exception as e:  # noqa: BLE001 - model hiccup: try next run
                n_fail += 1
                print(f"  model failed on {b['state']} {b['id']}: {e}")
                continue
            results[bill_key(b)] = {"state": b["state"], "s": summary, "k": kind,
                                    "d": b.get("latest_action") or "", "t": topics}
            n_ok += 1
            if n_ok % 25 == 0:
                print(f"  {n_ok} done, {int(left / 60)} min left", flush=True)
                write_json(args.out, {"model": MODEL, "prompt": PROMPT_VERSION, "tags": [t["name"] for t in tags], "bills": results})
    write_json(args.out, {"model": MODEL, "prompt": PROMPT_VERSION, "tags": [t["name"] for t in tags], "bills": results})
    print(f"shard {args.shard}: {n_ok} read, {n_fail} to retry")
    return 0


def write_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    os.replace(tmp, path)


def cmd_merge(args):
    names, by_state = [], {}
    for p in args.parts:
        try:
            part = json.load(open(p))
        except (OSError, ValueError) as e:
            print(f"::warning::skipping {p} ({e})")
            continue
        if part.get("prompt") != PROMPT_VERSION or part.get("model") != MODEL:
            continue
        names = names or part.get("tags") or []
        for k, e in (part.get("bills") or {}).items():
            by_state.setdefault(e["state"], {})[k] = e
    pos = {n: i for i, n in enumerate(names)}
    os.makedirs(os.path.join(SITE, "ai", "topics"), exist_ok=True)
    for st, entries in sorted(by_state.items()):
        summ = load_done(st)
        tpath = os.path.join(SITE, "ai", "topics", f"{st}.json")
        try:
            tdoc = json.load(open(tpath))
            old_names = tdoc.get("tags") or []
            topics = {k: [old_names[i] for i in v if i < len(old_names)]
                      for k, v in (tdoc.get("bills") or {}).items()}
        except (OSError, ValueError):
            topics = {}
        for k, e in entries.items():
            summ[k] = [e["s"], e["k"], e["d"]]
            topics[k] = e["t"]
        write_json(os.path.join(SITE, "ai", f"{st}.json"),
                   {"model": MODEL, "prompt": PROMPT_VERSION, "bills": summ})
        write_json(tpath, {"tags": names, "bills": {
            k: [pos[t] for t in v if t in pos] for k, v in topics.items()}})
        print(f"{st}: +{len(entries)} (now {len(summ)})")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    w = sub.add_parser("work", help="read this shard's bills with the local model")
    w.add_argument("--shard", type=int, default=0)
    w.add_argument("--shards", type=int, default=1)
    w.add_argument("--minutes", type=float, default=60, help="stop after this long")
    w.add_argument("--cap", type=int, default=0, help="at most this many bills (0 = no cap)")
    w.add_argument("--states", default="", help="comma-separated codes (default: every place)")
    w.add_argument("--out", required=True)
    m = sub.add_parser("merge", help="fold shard outputs into site/ai/")
    m.add_argument("parts", nargs="+")
    args = ap.parse_args(argv)
    return cmd_work(args) if args.cmd == "work" else cmd_merge(args)


if __name__ == "__main__":
    sys.exit(main())
