# Working in this repo

Govbot Explore Bills: a static page (`site/index.html`) that explores the bills Govbot
publishes, a search page across every place (`site/search.html`), plus two stdlib-only Python builders for the plain-language summaries it alone
uses, run twice a day by `.github/workflows/refresh.yml`. GitHub Pages serves `site/` with no
build step (`.github/workflows/pages.yml`, at explorebills.getgovbot.org, set as the repo's Pages custom domain; old github.io links forward there; keep
links within the site are relative, never `/`). See README.md for the layout.

## Before calling any change done

Run every change — feature, fix or redesign — through these five questions, and say what
you found when you report back:

1. **Is it built in the most secure way?** No secrets in the repo or the browser; outside
   text (bill titles, sponsors, summaries) escaped before it hits the page (`textContent`,
   never raw `innerHTML` with outside data); external links `rel="noopener"`; only
   documented public sources, never scraped search pages.
2. **Is it built in the most efficient way?** The page downloads only what it shows (the
   small bill index first, a state's bills only when its catalog opens, a summary file only
   for the opened bill's state); animations stop when unseen and animate only
   `transform`/`opacity`.
3. **What regressions could it introduce?** Check both themes, phone + desktop, reduced
   motion, `#bill=` / `#state=` / `#q=` links, the downloads, and accessibility: keyboard
   alone, names a screen reader can read, 4.5:1 text contrast (ACCESSIBILITY.md). Prove it:
   run the tests (the Python ones and `node --test scripts/*.test.js`) and click through with
   `python3 -m http.server -d site`.
4. **Is there dead code, duplicate logic or an unused component?** Delete leftovers.
5. **Is anything more complicated than it needs to be?**

## Rules

- **The data is Govbot's.** Bills (`bills/index.json`, `bills/<state>.json`, `bills/chi_aux.json`),
  `people.json`, flags and the CSV downloads come from `https://getgovbot.org/dashboard/`
  (the page's `GOVBOT` constant), built by `chihacknight/govbot`'s deploy every 12 hours. A change
  to their shape is made there first. Hearings come from Govbot Public Hearings' `hearings.json`.
- **This repo owns** the page, `site/assets/us-states.json` (map outlines), and the summaries:
  `site/il_summaries.json` = `{billKey: synopsis}` and `site/summaries/<state>.json` =
  `{billKey: [summary, source URL]}`. `billKey` = `state~session~id`, each part
  `encodeURIComponent`-ed (Govbot's `GB.billKey`); the Python `bill_key` must match it.
- **The header, drawer and footer belong to Govbot.** Don't edit them here; `scripts/sync_shell.py`
  copies them daily into both pages (Govbot's links to this page become `./`). `govbot.css`, `govbot-shell.js`
  and `govbot-utils.js` load from Govbot's site by full address; keep using its tokens.
- **Builders:** Python standard library only (plus `pdftotext`). Pure `extract_*` functions are
  tested offline against real documents in `scripts/__snapshots__/`; only the default fetchers
  touch the network. Fail-soft: a transient failure (document unreachable, no pdftotext) is
  left uncached so it retries; a definitive miss is cached as `""` / `["", ""]`.
  **Never the wrong bill:** an official summary is kept only when the document names that bill.
- **Fetching legislature sites:** `scripts/tls.py` completes an incomplete certificate chain the
  way a browser does (ilga.gov, Michigan's sites). Send the User-Agent `chihacknight-civic-data/1.0`:
  ilga.gov and Michigan answer 403 to one containing "bot" or a URL. Never get around a real
  block (logins, CAPTCHAs, bot walls).
- **Never invent data.** A summary or link comes from its official source. The one exception
  is the AI summaries below, which are always labelled as AI and written only from official words.
- **AI summaries and topics (Dec 2026, per request: free, local model).**
  `scripts/build_ai_summaries.py`, run by `.github/workflows/ai-summaries.yml` twice a day on five
  free runners (about 5 hours each, newest bills first; a read bill is redone only after a newer
  action, or when `PROMPT_VERSION` / the model changes). Ollama runs `qwen3:8b` (`LLM_MODEL`) on
  the runner: no API key, no cost. The model (5.2 GB) and Ollama, pinned by `OLLAMA_VERSION` and
  cached without its unused NVIDIA libraries (~85 MB instead of 2.5 GB), come from GitHub's cache
  after the first run; change `OLLAMA_VERSION` to upgrade. It reads the best official words (`source_for`: IL synopsis /
  official summary → the record's abstract → the first 4,000 characters of the bill's own text,
  Govbot's `files/*_extracted.txt`, found through a tree-only clone of the data repo → the title).
  Two places get their text elsewhere: **California**, whose leginfo site now shows automated
  requests a Cloudflare check (so Govbot's text saver fails for the 2027–28 session), from the
  Legislature's own open bulk downloads (`CaTexts`: `pubinfo_<year>.zip` + the seven
  `pubinfo_daily_<Day>.zip`, `BILL_VERSION_TBL.dat` → the latest version's `.lob` XML; zips over
  500 MB, i.e. old sessions, are skipped); and **Chicago**, which has no data repo, from the
  legislation PDF the City Clerk's public API lists with each matter (`chi_text`, pdftotext).
  `clean_text` drops the leginfo menus from California's saved pages (text starts at "Bill Start").
  The model returns a 1–2 sentence plain-English summary plus 0–3 of Govbot's topics (an enum, so a
  topic can't be made up). `check_summary` drops a summary with a number, month or name not in
  what the model read (one retry, then `""`; topics kept). Files: `site/ai/<state>.json`
  `{model, prompt, bills: {billKey: [summary, based_on, date]}}` and `site/ai/topics/<state>.json`
  `{tags, bills: {billKey: [tag indexes]}}`. On ~24 s a bill (4 CPUs), five runners read about
  8,000 bills a day. Bump `PROMPT_VERSION` after changing the prompt: every bill is redone. Test:
  `python3 scripts/test_build_ai_summaries.py`.

## Page notes (carried over from Govbot's CLAUDE.md, Dec 2026)

- **Explore by place** (`renderExplore`): a Map view / List view toggle. The map is a US heat
  map from `assets/us-states.json`, shaded by each state's bill count (`EE_FILL`), with zoom and
  pan (`eeDidDrag` tells a drag from a click), a hatch for untracked states ("Coming soon..."),
  and chips for Congress (`usa`), DC, the territories and Chicago (`EE_TERR`). Clicking a place
  shows its detail card; "Open all N bills" opens its catalog. The list view is a grid of flag
  cards with a Sort menu (`eeSort`).
- **The catalog** is a popup (`#results-overlay`, solid dim, no `backdrop-filter`) that loads the
  state's file (`loadState`, cached; it also reads `ai/topics/<code>.json` and uses the AI's
  topics in place of Govbot's keyword tags for every bill the model has read, `b.aiTopics`; the
  card then says "Topics picked by AI"; the search files get the same topics in `build_search_files.py`), shows 10 bills at a time ("Show 10 more", `appendRows`),
  and has its own search (`#results-search`) and filters (`#filters`: topic, session, chamber,
  date). Clear keeps the open state (`clearBillFilters(keepState)`). Search text is built once
  per bill and includes each sponsor's roster full name (`rosterSearchName`, `flipName`).
- **Chicago** (`chi`) rides with the territories (chip "CHI", kind "City"); routine Clerk matters
  are under an "Auxiliary" tab (`bills/chi_aux.json`, fetched when the tab opens). Its card links
  the City Clerk, skips the govbot-data record, and shows a city timeline (`CITY_STAGES`).
- **A bill's card** (`openDetails`) opens its state's catalog underneath (`openBillInCatalog`), pushes
  `#bill=<billKey>` (Back closes it), plays a CSS book animation on the first bill of a visit
  (skipped under reduced motion), and shows topics, a status timeline (`billStageIndex`), "Share
  this bill", sponsors with party and seat (`matchLegislator` against Govbot's `people.json`), and
  "What is this bill about": the AI summary when there is one (`aiSummaryFor`, `.m-ai`), always
  with its label (`.m-ai-note`, what it was written from) and the official wording folded under
  "Official wording"; otherwise `plainSummary` (Illinois synopsis → official summary for
  `SUMMARY_STATES` (keep in sync with `build_bill_summaries.py`'s `STATES`) → the record's abstract
  → a descriptive other title → the title when it reads like one → subjects). Long summaries
  scroll (`.m-plain`, `.is-scroll`).
- **Deep links:** `#bill=<key>`, `#state=<code>` (optionally `&q=`), `#q=<id>`; a bare `#q=` with
  no state goes to `search.html?q=`, and `#download` to Govbot's Download page.
- **Search** (Dec 2026): the hero box on `index.html` (results as you type; Enter opens
  `search.html?q=…&in=<codes>&topic=<name>`, the results page, `noindex`). The search runs in a Web
  Worker (`assets/search-worker.js`) over this site's own `search/<code>.json` files (~10 MB gzipped
  for all 53 places, Dec 2026), so typing never waits on it. `scripts/build_search_files.py` builds
  them in `pages.yml` at every publish from Govbot's full `bills/<code>.json` (Govbot's lean
  `bills/search/` columns plus the latest action date; gitignored, fail-soft); a place whose file is
  missing falls back to Govbot's `bills/search/<code>.json`, whose cards just show no date. Nothing loads until the box is
  used (the hero's scripts and `assets/search.css` load on first focus). A query that names a place
  ("IL HB 1234", "texas water") or a picked place reads only those files; otherwise files load 3 at a
  time, biggest and smallest in turn, and each place's results show as it lands ("Searching… 12 of 53
  places", Stop). Every search reads every place it needs, on phones too (per request, Dec 2026:
  "Search the rest should be default"); only on Save-Data/2G does a search across every place stop at
  ~2 MB (`SAVE_DATA_BUDGET`, sent as the worker's `config.budget`: "Search the rest", with a tip to
  pick a place or add a bill number); a named or picked place is never capped. Matching (`assets/search-core.js`, tested by `node --test scripts/*.test.js`): words in
  any order, prefixes, one typo for 5+ letters, accents folded, bill numbers without spaces or leading
  zeros (a bill-number-only query lists numbers starting with it, exact first), topic words rank below
  the same word in a title. Places appear in arrival order (nothing moves while streaming), re-sorted
  only when the query changes. Cards link `./#bill=<key>` (`GB.billKey`). Recent searches stay on the
  device (`explore-recent-searches`, 5). Cards show "Latest action <date>" (`niceDate`).
- **Theme:** both pages set `data-theme` before paint (dark unless `site-theme` = light) and load
  `assets/site-theme.js` after `govbot-shell.js`.
- **Downloads:** the catalog's rainbow pill (`#dl-cat`) downloads Govbot's pre-built
  `bills-<code>.csv` (fetched as a Blob so it keeps its name across sites), or builds a CSV of the
  filtered rows (`billsToCsv` / `csvCell`, BOM + CRLF, formula guard), matching Govbot's
  `build_site_slices.py` rules.
