// Tests for the search worker's loading and ranking, with two tiny places served from memory:
// node --test scripts/search-worker.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ASSETS = path.join(__dirname, "../site/assets");
const TAGS = ["health care", "housing"];
const FILES = {
  "bills/index.json": { states: [{ code: "il", name: "Illinois" }, { code: "tx", name: "Texas" }], counts: { il: 4, tx: 3 },
    tags: TAGS.map((name) => ({ name })) },
  "bills/search/il.json": { tags: TAGS, bills: [
    ["il", "104th", "HB12", "Rent stabilization", "Muñoz, Nancy", [1]],
    ["il", "104th", "HB120", "School meals", "Smith", []],
    ["il", "104th", "SB5", "Insurance coverage", "Lee", [0, 1]],
    ["il", "104th", "HB7", "Housing trust fund", "Lee", [1]],
  ] },
  // This site's own Texas file (built on publish) carries dates; Illinois has none, so it falls back.
  "site:search/tx.json": { tags: TAGS, bills: [
    ["tx", "89", "HB 12", "Relating to water", "Bell, Cecil", [], "2026-11-02"],
    ["tx", "89", "HB 13", "Relating to housing authorities", "Bell", [1], "2026-10-01"],
    ["tx", "89", "SB 9", "Relating to property tax", "Hall", [], ""],
  ] },
  "bills/search/tx.json": { tags: TAGS, bills: [
    ["tx", "89", "HB 12", "Relating to water", "Bell, Cecil", []],
    ["tx", "89", "HB 13", "Relating to housing authorities", "Bell", [1]],
    ["tx", "89", "SB 9", "Relating to property tax", "Hall", []],
  ] },
};

function startWorker(config = {}) {
  const out = [];
  const ctx = { console, setTimeout, Promise, Map, Int32Array, Float32Array, Uint8Array, JSON, Math, String, Object, Array, RegExp, Error, Infinity,
    postMessage: (m) => out.push(m),
    fetch: (url) => {
      // Govbot's files at https://x/, this site's own (built on publish) at https://site/.
      const f = url.startsWith("https://site/") ? FILES["site:" + url.slice(13)] : FILES[url.replace("https://x/", "")];
      return Promise.resolve({ ok: !!f, status: f ? 200 : 404, json: () => Promise.resolve(JSON.parse(JSON.stringify(f))) });
    } };
  ctx.self = ctx;
  ctx.URL = URL;
  ctx.location = { href: "https://site/assets/search-worker.js" };
  ctx.importScripts = (f) => vm.runInContext(fs.readFileSync(path.join(ASSETS, f), "utf8"), ctx);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ASSETS, "search-worker.js"), "utf8"), ctx);
  const send = (m) => ctx.onmessage({ data: m });
  send(Object.assign({ t: "config", base: "https://x/" }, config));
  let id = 0;
  // Search and wait until every wanted place has been read; returns {groups, scope, suggestion}.
  async function search(q, opts = {}) {
    const my = ++id;
    out.length = 0;
    send(Object.assign({ t: "search", id: my, q }, opts));
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 5));
      const res = out.find((m) => m.t === "results" && m.id === my);
      const last = out.filter((m) => m.id === my && m.progress).pop();
      if (res && (!res.progress || (last && (last.progress.done >= last.progress.total || last.progress.paused)))) {
        const groups = res.groups.concat(out.filter((m) => m.t === "group" && m.id === my && m.group).map((m) => m.group));
        // (JSON round trip: the worker's arrays come from another realm)
        return JSON.parse(JSON.stringify({ groups, scope: res.parsed.scope, suggestion: (last && last.suggestion) || res.suggestion,
          progress: last && last.progress }));
      }
    }
    throw new Error("search never finished: " + q);
  }
  return { search };
}
const ids = (g) => g.rows.map((r) => r.id);
const byCode = (r, code) => r.groups.find((g) => g.code === code);

test("words: any order, accents folded, every place read", async () => {
  const w = startWorker();
  const r = await w.search("nancy munoz");
  assert.deepStrictEqual(r.groups.map((g) => g.code), ["il"]);
  assert.deepStrictEqual(ids(r.groups[0]), ["HB12"]);
});

test("a title match outranks a topic-only match", async () => {
  const w = startWorker();
  const r = await w.search("housing");
  assert.deepStrictEqual(ids(byCode(r, "il")), ["HB7", "HB12", "SB5"]);
  assert.strictEqual(ids(byCode(r, "tx"))[0], "HB 13");
});

test("a bill number lists numbers that start with it, the exact one first and marked", async () => {
  const w = startWorker();
  const r = await w.search("HB 0012");
  assert.deepStrictEqual(ids(byCode(r, "il")), ["HB12", "HB120"]);
  assert.strictEqual(byCode(r, "il").rows[0].idMatch, true);
  assert.strictEqual(byCode(r, "il").rows[1].idMatch, false);
  assert.deepStrictEqual(ids(byCode(r, "tx")), ["HB 12"]);
});

test("naming a place searches only it; picked places and topics filter", async () => {
  const w = startWorker();
  let r = await w.search("IL HB 12");
  assert.deepStrictEqual(r.scope, ["il"]);
  assert.deepStrictEqual(r.groups.map((g) => g.code), ["il"]);
  r = await w.search("relating", { places: ["tx"], topics: ["housing"] });
  assert.deepStrictEqual(r.groups.map((g) => [g.code, ids(g)]), [["tx", ["HB 13"]]]);
});

test("one typo is forgiven; two get a 'did you mean'", async () => {
  const w = startWorker();
  let r = await w.search("insurnace");
  assert.deepStrictEqual(ids(byCode(r, "il")), ["SB5"]);
  r = await w.search("insrnace");
  assert.strictEqual(r.groups.length, 0);
  assert.strictEqual(r.suggestion, "insurance");
});

test("a search reads every place by default", async () => {
  const r = await startWorker().search("relating");
  assert.deepStrictEqual([r.progress.paused, r.progress.done, r.progress.total], [false, 2, 2]);
});

test("a Save-Data budget pauses a search across every place, never a scoped one", async () => {
  let w = startWorker({ budget: 1 });
  let r = await w.search("relating");
  assert.strictEqual(r.progress.paused, true);
  assert.deepStrictEqual([r.progress.done, r.progress.total], [1, 2]);
  w = startWorker({ budget: 1 });
  r = await w.search("relating", { places: ["il", "tx"] });
  assert.deepStrictEqual([r.progress.paused, r.progress.done], [false, 2]);
  w = startWorker({ budget: 1 });
  r = await w.search("Texas relating");
  assert.deepStrictEqual(r.groups.map((g) => g.code), ["tx"]);
});

test("this site's own file (with dates) is read first; Govbot's when it's missing", async () => {
  const w = startWorker();
  const r = await w.search("relating water");
  assert.strictEqual(byCode(r, "tx").rows[0].date, "2026-11-02");
  const il = await w.search("rent stabilization");
  assert.strictEqual(byCode(il, "il").rows[0].date, "");
});
