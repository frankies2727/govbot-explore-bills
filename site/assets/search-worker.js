/* Govbot Explore Bills search worker: downloads Govbot's per-place search files, indexes
   them and answers searches, all off the page's main thread so typing never stalls.

   Loading: nothing is fetched until a search starts. A search that names a place ("IL HB 12",
   "texas housing") or has places picked reads only those files. Otherwise the files load three
   at a time, biggest and smallest in turn (so the first results land fast while the busiest
   places still come early), and each place's results are sent as soon as its file is indexed.
   Loading stops while the box is empty, on "pause" (the Stop button), and once the visit has
   downloaded its budget (a search across every place from the hero box or on a phone: about
   2.5 MB compressed; any search on a Save-Data or 2G connection: about 2 MB) until "resume" (Search the rest). Files are kept for the visit; the browser's
   cache keeps them for Govbot's 10 minutes.

   Messages in:  config {base, saveData} · search {id, q, places, topics, auto, budget} ·
                 more {id, code, offset, limit} · pause · resume
   Messages out: meta {places, tags} · results {id, groups, progress, parsed, suggestion} ·
                 group {id, group, progress, suggestion} · progress {id, progress, suggestion} ·
                 more {id, code, offset, rows} */
"use strict";
importScripts("search-core.js");
var C = self.GBSearchCore;

// Budgets count uncompressed bytes (Govbot's files compress about 4 to 1).
// A file's size is estimated from its bill count (about 150 bytes a bill, Dec 2026).
var TOP = 5, CONCURRENCY = 3, SAVE_DATA_BUDGET = 8e6, CHUNK = 4000, BYTES_PER_BILL = 150;
var base = "", saveData = false;
var meta = null, names = [], codes = {}, est = {}, order = [];
// spent: estimated bytes of every file started this visit; a budget caps it until "resume".
var shards = {}, pending = {}, failed = {}, active = 0, paused = false, spent = 0, unlimited = false;
var vocab = new Map(), wordList = [], freq = [];
var memo = new Map();
var cur = null, waiting = null;

self.onmessage = function (e) {
  var m = e.data;
  if (m.t === "config") { base = m.base; saveData = !!m.saveData; loadMeta(); }
  else if (m.t === "search") { if (meta) search(m); else waiting = m; }
  else if (m.t === "more") more(m);
  else if (m.t === "pause") { paused = true; progressOnly(); }
  else if (m.t === "resume") { paused = false; unlimited = true; if (cur) cur.budget = Infinity; pump(); progressOnly(); }
};

function loadMeta() {
  fetch(base + "bills/index.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (d) {
      var counts = d.counts || {};
      var places = (d.states || []).filter(function (s) { return counts[s.code]; })
        .map(function (s) { return { code: s.code, name: s.name, count: counts[s.code] }; });
      places.forEach(function (p) { codes[p.code] = true; est[p.code] = p.count * BYTES_PER_BILL; });
      names = C.placeNames(places);
      // Biggest, smallest, next biggest, next smallest, ...
      var bySize = places.slice().sort(function (a, b) { return b.count - a.count; });
      while (bySize.length) { order.push(bySize.shift().code); if (bySize.length) order.push(bySize.pop().code); }
      meta = { places: places, tags: (d.tags || []).map(function (t) { return t.name; }) };
      self.postMessage({ t: "meta", places: places, tags: meta.tags });
      if (waiting) { search(waiting); waiting = null; }
    })
    .catch(function () { self.postMessage({ t: "meta", error: true }); });
}

/* ---------- loading and indexing ---------- */

// Start the next files this search wants, within its budget: a file too big for what's left is
// skipped for smaller ones; when nothing left fits, loading pauses ("Search the rest").
function pump() {
  while (cur && !paused && active < CONCURRENCY) {
    var code = null, left = false;
    for (var i = 0; i < cur.want.length; i++) {
      var c = cur.want[i];
      if (shards[c] || pending[c] || failed[c]) continue;
      left = true;
      if (!spent || spent + est[c] <= cur.budget) { code = c; break; }
    }
    if (!code) {
      if (left && !active) { paused = true; progressOnly(); }
      return;
    }
    spent += est[code];
    load(code);
  }
}

function getJSON(url) {
  return fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
}

function load(code) {
  pending[code] = true; active++;
  // This site's own search file (with dates, built when the site publishes,
  // scripts/build_search_files.py); Govbot's (no dates) if it isn't there.
  var file = encodeURIComponent(code) + ".json";
  getJSON(new URL("../search/" + file, self.location.href).href)
    .catch(function () { return getJSON(base + "bills/search/" + file); })
    .then(function (d) { return index(code, d); })
    .then(function (sh) { shards[code] = sh; }, function () { failed[code] = true; })
    .then(function () {
      delete pending[code]; active--;
      if (cur && cur.want.indexOf(code) !== -1) {
        var g = shards[code] ? searchShard(shards[code]) : null;
        if (g) cur.res[code] = g;
        self.postMessage({ t: "group", id: cur.id, group: g && g.count ? groupOut(g) : null,
          progress: progress(), suggestion: suggestion() });
      }
      pump();
    });
}

// Index a place's rows a slice at a time (so a new search can be answered in between) into
// compact postings: for each word, the rows that have it, in one Int32Array per place.
// Topic names are indexed as "#word" so a title match outranks a topic-only one.
var idPrefixes = {};
function index(code, d) {
  var tags = d.tags || [], rows = d.bills || [], n = rows.length;
  var sh = { code: code, rows: rows, tags: tags, idc: new Array(n), lmap: new Map(), off: null, dat: null,
    mark: new Int32Array(n), score: new Float32Array(n), tw: new Uint8Array(n), stamp: 1 };
  var flat = [], start = new Int32Array(n + 1);
  return new Promise(function (resolve) {
    var r = 0;
    (function slice() {
      for (var end = Math.min(r + CHUNK, n); r < end; r++) {
        var row = rows[r];
        var idc = sh.idc[r] = C.compactId(row[2]);
        var lead = idc.match(/^\p{L}+/u);
        if (lead) idPrefixes[lead[0]] = true;
        var ws = C.rowWords(row[2] || "", row[3] || "", row[4] || "");
        (row[5] || []).forEach(function (t) { C.words(tags[t] || "").forEach(function (w) { ws.push("#" + w); }); });
        start[r] = flat.length;
        for (var j = 0; j < ws.length; j++) {
          var gid = vocab.get(ws[j]);
          if (gid === undefined) { gid = wordList.length; vocab.set(ws[j], gid); wordList.push(ws[j]); freq.push(0); }
          freq[gid]++;
          flat.push(gid);
        }
      }
      if (r < n) return setTimeout(slice, 0);
      start[n] = flat.length;
      // Count rows per word, then fill each word's run.
      var counts = [];
      for (var i = 0; i < flat.length; i++) {
        var lid = sh.lmap.get(flat[i]);
        if (lid === undefined) { lid = counts.length; sh.lmap.set(flat[i], lid); counts.push(0); }
        counts[lid]++;
      }
      var off = sh.off = new Int32Array(counts.length + 1);
      for (i = 0; i < counts.length; i++) off[i + 1] = off[i] + counts[i];
      var fill = off.slice(0, counts.length), dat = sh.dat = new Int32Array(flat.length);
      for (var rr = 0; rr < n; rr++) {
        for (i = start[rr]; i < start[rr + 1]; i++) dat[fill[sh.lmap.get(flat[i])]++] = rr;
      }
      resolve(sh);
    })();
  });
}

/* ---------- searching ---------- */

// The words of the whole vocabulary a query word matches, remembered per word and topped
// up as new places add words.
function cands(t) {
  var m = memo.get(t);
  if (!m) {
    if (memo.size > 300) memo.clear();
    m = { upto: 0, g: [], w: [] };
    memo.set(t, m);
  }
  for (var i = m.upto; i < wordList.length; i++) {
    var w = wordList[i];
    // A topic word counts for less than the same word in a title, sponsor or bill number.
    var wm = w.charCodeAt(0) === 35 ? (C.wordMatch(t, w.slice(1)) ? 1 : 0) : C.wordMatch(t, w);
    if (wm) { m.g.push(i); m.w.push(wm); }
  }
  m.upto = wordList.length;
  return m;
}

function search(m) {
  var p = C.parseQuery(m.q, names, codes);
  var scope = m.auto === false ? [] : p.scope;
  if (m.auto === false && p.scope.length) p = C.parseQuery(m.q, [], null);
  var picked = (m.places || []).filter(function (c) { return codes[c]; });
  var want = picked.length ? picked : scope.length ? scope : order;
  // Something to search for: words, a named or picked place, or a topic.
  var any = p.tokens.length || scope.length || picked.length || (m.topics || []).length;
  if (!any) { cur = null; self.postMessage({ t: "results", id: m.id, groups: [], progress: null, parsed: p }); return; }
  paused = false;   // a new search loads again (Stop holds only for the search it stopped)
  cur = { id: m.id, q: m.q, p: p, want: want.slice().sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); }),
    topics: m.topics || [], ids: {}, res: {},
    // A caller's budget (hero, phones) applies only to a search across every place.
    budget: unlimited ? Infinity : Math.min(want === order && m.budget || Infinity, saveData ? SAVE_DATA_BUDGET : Infinity) };
  p.ids.forEach(function (x) { cur.ids[x] = true; });
  var groups = [];
  cur.want.forEach(function (code) {
    if (!shards[code]) return;
    var g = searchShard(shards[code]);
    cur.res[code] = g;
    if (g.count) groups.push(groupOut(g));
  });
  self.postMessage({ t: "results", id: m.id, groups: groups, progress: progress(),
    parsed: { tokens: p.tokens, ids: p.ids, scope: scope }, suggestion: suggestion() });
  pump();
}

function searchShard(sh) {
  // Refreshed per place: a newly read place may have added words the query matches.
  var tokCands = cur.cands = cur.p.tokens.map(cands);
  var n = sh.rows.length, nT = tokCands.length;
  var topicIds = cur.topics.map(function (t) { return sh.tags.indexOf(t); }).filter(function (i) { return i !== -1; });
  if (cur.topics.length && !topicIds.length) return { code: sh.code, count: 0, idCount: 0, ord: [], sc: [] };
  var list = [], r, k, i;
  if (idOnly()) return searchIds(sh, topicIds);
  var b = sh.stamp; sh.stamp += nT + 2;
  var mark = sh.mark, score = sh.score, tw = sh.tw;
  if (!nT) {
    for (r = 0; r < n; r++) { list.push(r); score[r] = 0; mark[r] = b + nT; }
  }
  for (k = 0; k < nT; k++) {
    var c = tokCands[k], need = b + k, got = b + k + 1;
    for (i = 0; i < c.g.length; i++) {
      var lid = sh.lmap.get(c.g[i]);
      if (lid === undefined) continue;
      var w = c.w[i];
      for (var j = sh.off[lid], je = sh.off[lid + 1]; j < je; j++) {
        r = sh.dat[j];
        var mr = mark[r];
        if (k === 0 ? mr < b : mr === need) {
          mark[r] = got; tw[r] = w;
          if (k === 0) { score[r] = w; list.push(r); } else score[r] += w;
        } else if (mr === got && w > tw[r]) { score[r] += w - tw[r]; tw[r] = w; }
      }
    }
  }
  var final = b + nT, out = [], idCount = 0;
  for (i = 0; i < list.length; i++) {
    r = list[i];
    if (mark[r] !== final) continue;
    if (!hasTopic(sh, r, topicIds)) continue;
    if (cur.ids[sh.idc[r]]) { score[r] += 100; idCount++; }
    out.push(r);
  }
  out.sort(function (x, y) { return score[y] - score[x] || x - y; });
  var sc = out.map(function (x) { return score[x]; });
  return { code: sh.code, count: out.length, idCount: idCount, ord: out, sc: sc };
}

// A query that is only bill numbers ("HB 12", "sb 813") whose letters are a real bill prefix
// lists the bills whose number starts with it, the exact number first. Matching it as words
// would also find every "12" in every title. ("covid 19" isn't a prefix, so it stays words.)
function idOnly() {
  var p = cur.p;
  return p.ids.length > 0 && p.tokens.join("") === p.ids.join("") && p.ids.every(function (x) {
    var lead = x.match(/^\p{L}+/u);
    return lead && idPrefixes[lead[0]];
  });
}
function hasTopic(sh, r, topicIds) {
  if (!topicIds.length) return true;
  var rt = sh.rows[r][5] || [];
  for (var k = 0; k < topicIds.length; k++) if (rt.indexOf(topicIds[k]) !== -1) return true;
  return false;
}
function searchIds(sh, topicIds) {
  var ids = cur.p.ids, out = [], score = sh.score, idCount = 0;
  for (var r = 0; r < sh.rows.length; r++) {
    var idc = sh.idc[r];
    for (var k = 0; k < ids.length; k++) {
      if (idc.lastIndexOf(ids[k], 0) !== 0 || !hasTopic(sh, r, topicIds)) continue;
      if (idc === ids[k]) { score[r] = 103; idCount++; } else score[r] = 50 - Math.min(40, idc.length - ids[k].length);
      out.push(r);
      break;
    }
  }
  out.sort(function (x, y) { return score[y] - score[x] || x - y; });
  return { code: sh.code, count: out.length, idCount: idCount, ord: out, sc: out.map(function (x) { return score[x]; }) };
}

function rowOut(sh, r, s) {
  var row = sh.rows[r];
  return { state: row[0], session: row[1], id: row[2], title: row[3], sponsors: row[4] || "",
    tags: (row[5] || []).map(function (t) { return sh.tags[t]; }).filter(Boolean), date: row[6] || "",
    idMatch: !!cur.ids[sh.idc[r]], score: s };
}

function groupOut(g) {
  var sh = shards[g.code], rows = [];
  for (var i = 0; i < Math.min(TOP, g.count); i++) rows.push(rowOut(sh, g.ord[i], g.sc[i]));
  return { code: g.code, count: g.count, idCount: g.idCount, rows: rows };
}

function more(m) {
  if (!cur || cur.id !== m.id || !cur.res[m.code]) return;
  var g = cur.res[m.code], sh = shards[m.code], rows = [];
  for (var i = m.offset; i < Math.min(m.offset + m.limit, g.count); i++) rows.push(rowOut(sh, g.ord[i], g.sc[i]));
  self.postMessage({ t: "more", id: m.id, code: m.code, offset: m.offset, rows: rows });
}

function progress() {
  if (!cur) return null;
  var done = 0, bad = [];
  cur.want.forEach(function (c) { if (shards[c]) done++; else if (failed[c]) { done++; bad.push(c); } });
  return { done: done, total: cur.want.length, failed: bad, paused: paused && done < cur.want.length,
    only: cur.want.length <= 3 ? cur.want : null };
}
function progressOnly() { if (cur) self.postMessage({ t: "progress", id: cur.id, progress: progress(), suggestion: suggestion() }); }

// "Did you mean": once every file is read (or loading paused) and nothing matched, the closest known word
// (two edits at most, the most common one) for each query word that matched no word at all.
function suggestion() {
  if (!cur || !cur.p.tokens.length) return null;
  var pr = progress();
  if (pr.done < pr.total && !pr.paused) return null;
  for (var code in cur.res) if (cur.res[code].count) return null;
  var fixed = {}, changed = false;
  cur.p.tokens.forEach(function (t) {
    if (t.length < 4 || cands(t).g.length) return;
    var best = -1, bestD = 3;
    for (var i = 0; i < wordList.length; i++) {
      var w = wordList[i];
      // Typos rarely touch both of the first two letters; skipping those keeps this quick.
      if (Math.abs(w.length - t.length) > 2 || (w[0] !== t[0] && w[1] !== t[1])) continue;
      var d = C.distance(t, w, 2);
      if (d < bestD || (d === bestD && best !== -1 && freq[i] > freq[best])) { bestD = d; best = i; }
    }
    if (best !== -1) { fixed[t] = wordList[best]; changed = true; }
  });
  if (!changed) return null;
  return String(cur.q).trim().split(/\s+/).map(function (raw) {
    var w = C.words(raw);
    return w.length === 1 && fixed[w[0]] ? fixed[w[0]] : raw;
  }).join(" ");
}
