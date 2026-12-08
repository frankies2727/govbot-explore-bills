/* Govbot Explore Bills search: the pure parts, shared by the search worker (matching),
   the pages (highlighting) and the tests (`node --test scripts/*.test.js`). No DOM, no network.

   A bill row is Govbot's lean search row: [state, session, id, title, sponsors, [tag ids]].
   Matching is word based and forgiving: case and accents are folded, words match in any
   order, a word matches as a prefix ("hous" finds "housing"), a word of 5+ letters may
   carry one typo (a letter wrong, missing, extra or two swapped), numbers ignore leading
   zeros, and a bill number matches whatever its spacing ("HB 0012" = "hb12"). */
(function (root) {
  "use strict";

  var SPLIT = /[^\p{L}\p{N}]+/u;
  var STOP = { a: 1, an: 1, the: 1, of: 1, and: 1, or: 1, to: 1, "for": 1, "in": 1, on: 1,
    at: 1, by: 1, "with": 1, about: 1 };

  function fold(s) {
    return String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  }
  function stripZeros(d) { return d.replace(/^0+(?=\d)/, ""); }
  function normWord(w) { return /^\d+$/.test(w) ? stripZeros(w) : w; }

  // The words of a text, folded, in order (duplicates kept), numbers without leading zeros.
  function words(s) {
    var parts = fold(s).split(SPLIT), out = [];
    for (var i = 0; i < parts.length; i++) if (parts[i]) out.push(normWord(parts[i]));
    return out;
  }

  // A bill number in one canonical form: "HB 0012" -> "hb12", "B26-0001" -> "b261".
  function compactId(s) {
    return fold(s).split(SPLIT).map(function (run) {
      return run.replace(/\d+/g, stripZeros);
    }).join("");
  }

  // The words a row is found by (each once): the bill number whole and in parts, the
  // title and the sponsors. "hb1234" also gives "hb" and "1234". (The worker adds the
  // topic names as "#word", so they rank below the same word in a title.)
  function rowWords(id, title, sponsors) {
    var seen = Object.create(null), out = [];
    function add(w) { if (w && !seen[w]) { seen[w] = 1; out.push(w); } }
    add(compactId(id));
    var all = words(id + " " + title + " " + sponsors);
    for (var i = 0; i < all.length; i++) {
      var w = all[i];
      add(w);
      var bits = w.match(/\p{L}+|\d+/gu);
      if (bits && bits.length > 1) for (var j = 0; j < bits.length; j++) add(normWord(bits[j]));
    }
    return out;
  }

  // True when a and b differ by at most one edit (substitution, insertion, deletion or
  // two neighbouring letters swapped).
  function within1(a, b) {
    var la = a.length, lb = b.length;
    if (la - lb > 1 || lb - la > 1) return false;
    var i = 0;
    while (i < la && i < lb && a.charCodeAt(i) === b.charCodeAt(i)) i++;
    if (la === lb) {
      if (i === la) return true;
      if (a.slice(i + 1) === b.slice(i + 1)) return true;
      return i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
    }
    return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  }

  // How a query word t matches a row word w: 3 exact, 2 prefix, 1 one typo, 0 no match.
  // Typos only for words of 5+ characters that aren't all digits (12345 never finds 12346).
  function wordMatch(t, w) {
    if (w === t) return 3;
    if (w.length > t.length && w.lastIndexOf(t, 0) === 0) return 2;
    if (t.length >= 5 && !/^\d+$/.test(t) && w.length >= t.length - 1) {
      if (within1(t, w)) return 1;
      for (var k = t.length - 1; k <= t.length + 1; k++) {
        if (w.length > k && within1(t, w.slice(0, k))) return 1;
      }
    }
    return 0;
  }

  // Edit distance with swaps (optimal string alignment), stopping early above max.
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      var best = i;
      for (j = 1; j <= b.length; j++) {
        var c = a[i - 1] === b[j - 1] ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v;
        if (v < best) best = v;
      }
      if (best > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }

  // Words that name a place: each jurisdiction's own name plus a few everyday ones.
  var ALIASES = {
    usa: ["congress", "us congress", "u s congress", "federal", "usa", "united states"],
    chi: ["chicago", "chicago city council"],
    dc: ["district of columbia", "washington dc", "washington d c", "d c"]
  };
  // places: [{code, name}] -> [{code, words:[...]}], longest first.
  function placeNames(places) {
    var out = [];
    places.forEach(function (p) {
      var names = [p.name].concat(ALIASES[p.code] || []);
      names.forEach(function (n) { var w = words(n); if (w.length) out.push({ code: p.code, words: w }); });
    });
    return out.sort(function (a, b) { return b.words.length - a.words.length; });
  }

  // Letters then digits: a bill number written whole ("hb12") or as two words ("hb", "12").
  function idAt(toks, i) {
    var t = toks[i];
    if (!t) return false;
    if (/^\p{L}{1,10}\d/u.test(t)) return true;
    return /^\p{L}{1,10}$/u.test(t) && /^\d/.test(toks[i + 1] || "");
  }

  // Read a query: the place it names (a state's name anywhere, a code like "IL" written in
  // capitals or just before a bill number), the bill numbers in it, and the words left.
  // names = placeNames(...), codes = {code: true}.
  function parseQuery(q, names, codes) {
    var raw = String(q || "").trim().split(/\s+/).filter(Boolean);
    var rawFold = raw.map(function (r) { return fold(r).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""); });
    var toks = words(q), used = [], scope = [], i, j;
    // Place names (whole words, longest first).
    for (i = 0; i < toks.length; i++) {
      for (j = 0; j < (names || []).length; j++) {
        var n = names[j].words, ok = true;
        for (var k = 0; k < n.length; k++) if (used[i + k] || toks[i + k] !== n[k]) { ok = false; break; }
        if (ok) {
          for (k = 0; k < n.length; k++) used[i + k] = true;
          if (scope.indexOf(names[j].code) === -1) scope.push(names[j].code);
          break;
        }
      }
    }
    // A code: "IL" in capitals, or "il" right before a bill number ("il hb 12").
    if (codes) {
      for (i = 0; i < toks.length; i++) {
        if (used[i] || !codes[toks[i]]) continue;
        var ri = rawFold.indexOf(toks[i]);
        var caps = ri !== -1 && raw[ri].replace(/[^A-Za-z]/g, "") === raw[ri].replace(/[^A-Za-z]/g, "").toUpperCase() && /[A-Z]/.test(raw[ri]);
        if (caps || idAt(toks, i + 1)) {
          used[i] = true;
          if (scope.indexOf(toks[i]) === -1) scope.push(toks[i]);
        }
      }
    }
    var rest = toks.filter(function (t, x) { return !used[x]; });
    // Bill numbers in what's left.
    var ids = [];
    for (i = 0; i < rest.length; i++) {
      if (!idAt(rest, i)) continue;
      var whole = /\d/.test(rest[i]);
      var id = whole ? rest[i] : rest[i] + rest[i + 1];
      if (ids.indexOf(id) === -1) ids.push(id);
      if (!whole) i++;
    }
    // The words to match: drop little words and lone letters while others remain.
    var tokens = [];
    rest.forEach(function (t) { if (tokens.indexOf(t) === -1) tokens.push(t); });
    var keep = tokens.filter(function (t) { return !STOP[t] && (t.length > 1 || /\d/.test(t)); });
    if (keep.length) tokens = keep;
    return { tokens: tokens, ids: ids, scope: scope };
  }

  // Where to put <mark>s in a text for these query words: [[start, end], ...].
  function marks(text, tokens) {
    var out = [], re = /[\p{L}\p{N}]+/gu, m;
    text = String(text == null ? "" : text);
    if (!tokens || !tokens.length) return out;
    while ((m = re.exec(text))) {
      var w = normWord(fold(m[0]));
      for (var i = 0; i < tokens.length; i++) {
        if (wordMatch(tokens[i], w)) { out.push([m.index, m.index + m[0].length]); break; }
      }
    }
    return out;
  }

  var api = { fold: fold, words: words, compactId: compactId, rowWords: rowWords,
    wordMatch: wordMatch, distance: distance, placeNames: placeNames, parseQuery: parseQuery, marks: marks };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GBSearchCore = api;
})(typeof self !== "undefined" ? self : this);
