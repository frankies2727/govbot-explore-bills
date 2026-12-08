/* Govbot Explore Bills search, the page side: the worker connection, the result card,
   recent searches, the "/" shortcut, and the search box in the main page's hero
   (results as you type; Enter opens search.html?q=). search.html builds its full results
   page on top of window.GBSearch. Needs search-core.js (highlighting) and Govbot's
   govbot-utils.js (GB.billKey). All outside text goes in with textContent. */
(function () {
  "use strict";
  var GOVBOT = "https://getgovbot.org/dashboard/";
  var C = window.GBSearchCore;
  var RECENT_KEY = "explore-recent-searches", RECENT_MAX = 5;
  // A search across every place from the hero box (a quick look) or on a phone reads about
  // 2.5 MB (compressed) of places, then offers "Search the rest". Desktop pages read everything.
  var HERO_BUDGET = 10e6;
  function phoneBudget() {
    return window.matchMedia && matchMedia("(max-width: 760px), (pointer: coarse)").matches ? HERO_BUDGET : undefined;
  }

  /* ---------- the worker (started on the first search) ---------- */
  var worker = null, seq = 0, listeners = [], meta = null, metaWaiters = [];
  function start() {
    if (worker) return;
    worker = new Worker("assets/search-worker.js");
    var conn = navigator.connection || {};
    worker.postMessage({ t: "config", base: GOVBOT, saveData: !!conn.saveData || /2g/.test(conn.effectiveType || "") });
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.t === "meta") { meta = m; metaWaiters.splice(0).forEach(function (f) { f(m); }); }
      listeners.forEach(function (f) { f(m); });
    };
  }
  var engine = {
    on: function (f) { listeners.push(f); },
    meta: function (f) { start(); if (meta) f(meta); else metaWaiters.push(f); },
    // opts: {places: [codes], topics: [names], auto: false to ignore place names in the words,
    //        budget: uncompressed bytes to download before pausing}
    search: function (q, opts) {
      start();
      opts = opts || {};
      seq++;
      worker.postMessage({ t: "search", id: seq, q: q, places: opts.places || [], topics: opts.topics || [],
        auto: opts.auto !== false, budget: opts.budget });
      return seq;
    },
    more: function (code, offset, limit) { if (worker) worker.postMessage({ t: "more", id: seq, code: code, offset: offset, limit: limit }); },
    pause: function () { if (worker) worker.postMessage({ t: "pause" }); },
    resume: function () { if (worker) worker.postMessage({ t: "resume" }); }
  };

  function placeName(code) {
    var p = meta && meta.places.filter(function (x) { return x.code === code; })[0];
    return p ? p.name : String(code || "").toUpperCase();
  }
  function flagSrc(code) { return GOVBOT + "flags/" + (code === "usa" ? "us" : code) + ".png"; }
  function flag(code) {
    var img = document.createElement("img");
    img.className = "sr-flag"; img.alt = ""; img.width = 21; img.height = 14; img.loading = "lazy"; img.decoding = "async";
    img.src = flagSrc(code);
    img.addEventListener("error", function () { img.remove(); });
    return img;
  }

  /* ---------- text with <mark>s, built from text nodes ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function highlight(parent, text, tokens) {
    text = String(text == null ? "" : text);
    var at = 0;
    C.marks(text, tokens).forEach(function (m) {
      if (m[0] > at) parent.appendChild(document.createTextNode(text.slice(at, m[0])));
      parent.appendChild(el("mark", "", text.slice(m[0], m[1])));
      at = m[1];
    });
    if (at < text.length) parent.appendChild(document.createTextNode(text.slice(at)));
    return parent;
  }
  function clip(s, n) { s = String(s || ""); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s; }

  // "2026-11-02" -> "Nov 2, 2026" (a date-only string, read as a calendar day, not UTC midnight).
  function niceDate(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
    return m ? new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : d;
  }

  // One result. opts: {href, tag ("a" | "div"), compact}
  function card(row, tokens, opts) {
    opts = opts || {};
    var c = el(opts.tag || "a", "sr-card" + (opts.compact ? " is-compact" : "") + (row.idMatch ? " is-id" : ""));
    if (opts.href != null) c.href = opts.href;
    var head = el("span", "sr-head");
    head.appendChild(flag(row.state));
    head.appendChild(el("span", "sr-place", placeName(row.state)));
    var id = el("span", "sr-id");
    if (row.idMatch) id.appendChild(el("mark", "", row.id)); else highlight(id, row.id, tokens);
    head.appendChild(id);
    if (row.session && !opts.compact) head.appendChild(el("span", "sr-sess", "Session " + row.session));
    if (row.idMatch) head.appendChild(el("span", "sr-badge", "Bill number match"));
    c.appendChild(head);
    c.appendChild(highlight(el("span", "sr-title"), row.title || "(no title)", tokens));
    if (row.date) c.appendChild(el("span", "sr-date", "Latest action " + niceDate(row.date)));
    if (row.sponsors && !opts.compact) {
      var sp = el("span", "sr-spons");
      sp.appendChild(el("span", "sr-lbl", "Sponsors: "));
      highlight(sp, clip(row.sponsors, 160), tokens);
      c.appendChild(sp);
    }
    if (row.tags.length && !opts.compact) {
      var tg = el("span", "sr-tags");
      row.tags.forEach(function (t) { highlight(tg.appendChild(el("span", "sr-tag")), t, tokens); });
      c.appendChild(tg);
    }
    return c;
  }
  function billHash(row) { return "#bill=" + GB.billKey(row); }

  /* ---------- recent searches (this device only) ---------- */
  function recent() {
    try { var r = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); return Array.isArray(r) ? r.filter(function (x) { return typeof x === "string"; }).slice(0, RECENT_MAX) : []; }
    catch (e) { return []; }
  }
  function remember(q) {
    q = String(q || "").trim();
    if (!q) return;
    var r = recent().filter(function (x) { return x.toLowerCase() !== q.toLowerCase(); });
    r.unshift(q);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(r.slice(0, RECENT_MAX))); } catch (e) { /* storage blocked */ }
  }
  function forget() { try { localStorage.removeItem(RECENT_KEY); } catch (e) { /* storage blocked */ } }

  function progressText(p) {
    if (!p) return "";
    var where = p.only ? p.only.map(placeName).join(", ") : "all " + p.total + " places";
    if (p.done >= p.total) return "Searched " + where;
    if (p.only) return "Searching " + where + "…";
    return (p.paused ? "Searched " : "Searching… ") + p.done + " of " + p.total + " places";
  }

  // "/" focuses the search box, unless you're typing somewhere or a dialog is open.
  function slashFocus(input) {
    document.addEventListener("keydown", function (e) {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      var t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('[role="dialog"]:not([hidden])')) return;
      e.preventDefault();
      input.focus();
      input.select();
    });
  }

  /* ---------- the main page's hero box: results as you type ---------- */
  function hero(form) {
    var input = form.querySelector("input[type=search]"), pop = form.querySelector(".hs-pop");
    var timer = 0, opts = [], active = -1, last = null, groups = [], parsed = null;

    function close() {
      pop.hidden = true; input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant"); active = -1;
      engine.pause();
    }
    function open() { pop.hidden = false; input.setAttribute("aria-expanded", "true"); }
    function setActive(i) {
      opts.forEach(function (o, k) { o.el.classList.toggle("is-active", k === i); o.el.setAttribute("aria-selected", k === i ? "true" : "false"); });
      active = i;
      if (i >= 0) { input.setAttribute("aria-activedescendant", opts[i].el.id); opts[i].el.scrollIntoView({ block: "nearest" }); }
      else input.removeAttribute("aria-activedescendant");
    }
    function option(node, run) {
      node.id = "hs-opt-" + opts.length;
      node.setAttribute("role", "option");
      node.setAttribute("aria-selected", "false");
      node.addEventListener("mousedown", function (e) { e.preventDefault(); });
      node.addEventListener("click", run);
      opts.push({ el: node, run: run });
      return node;
    }
    function openBill(row) {
      remember(input.value);
      close();
      location.hash = billHash(row).slice(1);
    }
    function allUrl(q) { return "search.html?q=" + encodeURIComponent(q); }

    function draw(progress, suggestion) {
      var q = input.value.trim();
      pop.textContent = ""; opts = []; active = -1;
      var list = el("div", "hs-list");
      list.id = "hs-list"; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", q ? "Matching bills" : "Recent searches");
      if (!q) {
        var r = recent();
        if (!r.length) { close(); return; }
        pop.appendChild(el("div", "hs-sub", "Recent searches"));
        r.forEach(function (x) { list.appendChild(option(el("div", "hs-recent", x), function () { input.value = x; run(); })); });
        pop.appendChild(list);
        var clr = el("button", "hs-clear-recent", "Clear recent searches");
        clr.type = "button";
        clr.addEventListener("click", function () { forget(); close(); input.focus(); });
        pop.appendChild(clr);
        open();
        return;
      }
      // Status: places searched, Stop / Search the rest.
      var st = el("div", "hs-status");
      st.appendChild(el("span", "", progressText(progress)));
      if (progress && progress.done < progress.total) {
        var b = el("button", "hs-stop", progress.paused ? "Search the rest" : "Stop");
        b.type = "button";
        b.addEventListener("click", function () { if (progress.paused) engine.resume(); else engine.pause(); });
        st.appendChild(b);
      }
      pop.appendChild(st);
      // The best few across every place read so far: bill-number matches first.
      var rows = [], total = 0;
      groups.forEach(function (g) { total += g.count; rows = rows.concat(g.rows); });
      rows.sort(function (a, b) { return b.score - a.score; });
      rows.slice(0, 6).forEach(function (row) {
        list.appendChild(option(card(row, parsed ? parsed.tokens : [], { tag: "div", compact: true }), function () { openBill(row); }));
      });
      if (!rows.length && progress && progress.done >= progress.total) {
        pop.appendChild(el("div", "hs-none", "No bills match “" + q + "”."));
        if (suggestion) list.appendChild(option(el("div", "hs-recent", "Did you mean “" + suggestion + "”?"), function () { input.value = suggestion; run(); }));
      }
      var all = el("div", "hs-all", total ? "See all " + total.toLocaleString() + (progress && progress.done < progress.total ? "+" : "") + " results →" : "Open the search page →");
      list.appendChild(option(all, function () { remember(q); location.href = allUrl(q); }));
      pop.appendChild(list);
      open();
    }

    function run() {
      clearTimeout(timer);
      var q = input.value.trim();
      groups = []; parsed = null;
      if (!q) { engine.pause(); draw(null); return; }
      last = engine.search(q, { budget: HERO_BUDGET });
    }
    engine.on(function (m) {
      if (m.t === "meta" && m.error && input.value.trim()) {
        pop.textContent = "Couldn't reach Govbot's bill data just now. Check your connection and try again.";
        open();
        return;
      }
      if (m.id !== last || !input.value.trim()) return;
      if (m.t === "results") { groups = m.groups; parsed = m.parsed; }
      else if (m.t === "group") { if (m.group) groups = groups.concat([m.group]); }
      else if (m.t !== "progress") return;
      if (document.activeElement === input || form.contains(document.activeElement)) draw(m.progress, m.suggestion);
    });

    input.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(run, 150); });
    input.addEventListener("focus", function () { if (input.value.trim()) { last = null; run(); } else draw(null); });
    form.addEventListener("focusout", function (e) { if (!form.contains(e.relatedTarget)) close(); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (pop.hidden || !opts.length) return;
        e.preventDefault();
        var n = opts.length, i = e.key === "ArrowDown" ? active + 1 : active - 1;
        setActive(i < 0 ? n - 1 : i >= n ? 0 : i);
      } else if (e.key === "Enter") {
        if (active >= 0 && !pop.hidden) { e.preventDefault(); opts[active].run(); }
        else if (!input.value.trim()) e.preventDefault();
        else remember(input.value);       // the form goes to search.html?q=
      } else if (e.key === "Escape") {
        if (!pop.hidden) { e.preventDefault(); close(); }
        else if (input.value) { e.preventDefault(); input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); }
      }
    });
    if (document.activeElement === input) input.dispatchEvent(new Event("focus"));
  }

  window.GBSearch = { engine: engine, card: card, billHash: billHash, el: el, flag: flag, placeName: placeName,
    recent: recent, remember: remember, forget: forget, progressText: progressText, slashFocus: slashFocus,
    phoneBudget: phoneBudget };

  var heroForm = document.getElementById("hs");
  if (heroForm) hero(heroForm);
})();
