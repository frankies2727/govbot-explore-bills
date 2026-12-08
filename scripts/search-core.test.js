// Tests for the search matcher: node --test scripts/search-core.test.js
const test = require("node:test");
const assert = require("node:assert");
const S = require("../site/assets/search-core.js");

const PLACES = [{ code: "il", name: "Illinois" }, { code: "ny", name: "New York" }, { code: "in", name: "Indiana" },
  { code: "usa", name: "United States" }, { code: "chi", name: "Chicago City Council" }, { code: "dc", name: "District of Columbia" },
  { code: "wa", name: "Washington" }];
const NAMES = S.placeNames(PLACES);
const CODES = { il: 1, ny: 1, "in": 1, usa: 1, chi: 1, dc: 1, wa: 1 };
const parse = (q) => S.parseQuery(q, NAMES, CODES);

test("folds case and accents", () => {
  assert.deepStrictEqual(S.words("Muñoz, Nancy F."), ["munoz", "nancy", "f"]);
});

test("bill numbers ignore spacing, punctuation and leading zeros", () => {
  assert.strictEqual(S.compactId("HB 0012"), "hb12");
  assert.strictEqual(S.compactId("hb12"), "hb12");
  assert.strictEqual(S.compactId("H.B. 12"), "hb12");
  assert.strictEqual(S.compactId("B26-0001"), S.compactId("b26 1"));
  assert.strictEqual(S.compactId("HCONRES 1"), "hconres1");
});

test("a row is found by its number whole and in parts", () => {
  const w = S.rowWords("HB 0012", "An Act concerning housing housing", "Muñoz, Nancy");
  for (const x of ["hb12", "hb", "12", "housing", "munoz", "nancy", "act"]) assert.ok(w.includes(x), x);
  assert.strictEqual(w.filter((x) => x === "housing").length, 1);
  assert.ok(S.rowWords("HB1234", "", "").includes("1234"));
});

test("word matching: exact, prefix, one typo for long words only", () => {
  assert.strictEqual(S.wordMatch("housing", "housing"), 3);
  assert.strictEqual(S.wordMatch("hous", "housing"), 2);
  assert.strictEqual(S.wordMatch("hosuing", "housing"), 1);   // swap
  assert.strictEqual(S.wordMatch("educaton", "education"), 1); // missing letter
  assert.strictEqual(S.wordMatch("educatoin", "educational"), 1); // typo while typing a longer word
  assert.strictEqual(S.wordMatch("cat", "bat"), 0);             // short words need to be right
  assert.strictEqual(S.wordMatch("12345", "12346"), 0);         // never fuzzy numbers
  assert.strictEqual(S.wordMatch("housing", "hous"), 0);
});

test("distance counts a swap as one edit", () => {
  assert.strictEqual(S.distance("hosuing", "housing", 2), 1);
  assert.strictEqual(S.distance("abc", "xyz", 2), 3);
});

test("a state's name scopes the search; its words leave the query", () => {
  assert.deepStrictEqual(parse("illinois housing"), { tokens: ["housing"], ids: [], scope: ["il"] });
  assert.deepStrictEqual(parse("New York rent").scope, ["ny"]);
  assert.deepStrictEqual(parse("congress data centers").scope, ["usa"]);
  assert.deepStrictEqual(parse("washington dc budget").scope, ["dc"]);
});

test("a code scopes only in capitals or before a bill number", () => {
  assert.deepStrictEqual(parse("IL HB 1234"), { tokens: ["hb", "1234"], ids: ["hb1234"], scope: ["il"] });
  assert.deepStrictEqual(parse("il hb1234").scope, ["il"]);
  assert.deepStrictEqual(parse("taxes in schools"), { tokens: ["taxes", "schools"], ids: [], scope: [] });
});

test("bill numbers are found in a query; little words dropped", () => {
  assert.deepStrictEqual(parse("HB 0012").ids, ["hb12"]);
  assert.deepStrictEqual(parse("sb813 the budget"), { tokens: ["sb813", "budget"], ids: ["sb813"], scope: [] });
  assert.deepStrictEqual(parse("the").tokens, ["the"]);
});

test("marks covers matched words, including a typo", () => {
  const t = "An Act concerning Housing and education";
  assert.deepStrictEqual(S.marks(t, ["hous", "educaton"]).map(([a, b]) => t.slice(a, b)), ["Housing", "education"]);
  assert.deepStrictEqual(S.marks("Muñoz, Nancy", ["munoz"]), [[0, 5]]);
});
