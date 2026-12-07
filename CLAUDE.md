# Working in this repo

Govbot Explore Bills: one static page (`site/index.html`) that explores the bills Govbot
publishes, plus two stdlib-only Python builders for the plain-language summaries it alone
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
   run the tests and click through with `python3 -m http.server -d site`.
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
  copies them daily (Govbot's links to this page become `./`). `govbot.css`, `govbot-shell.js`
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
- **Never invent data.** A summary or link comes from its official source.

## Page notes (carried over from Govbot's CLAUDE.md, Dec 2026)

- **Explore by place** (`renderExplore`): a Map view / List view toggle. The map is a US heat
  map from `assets/us-states.json`, shaded by each state's bill count (`EE_FILL`), with zoom and
  pan (`eeDidDrag` tells a drag from a click), a hatch for untracked states ("Coming soon..."),
  and chips for Congress (`usa`), DC, the territories and Chicago (`EE_TERR`). Clicking a place
  shows its detail card; "Open all N bills" opens its catalog. The list view is a grid of flag
  cards with a Sort menu (`eeSort`).
- **The catalog** is a popup (`#results-overlay`, solid dim, no `backdrop-filter`) that loads the
  state's file (`loadState`, cached), shows 10 bills at a time ("Show 10 more", `appendRows`),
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
  "What is this bill about" (`plainSummary`: Illinois synopsis → official summary for
  `SUMMARY_STATES` (keep in sync with `build_bill_summaries.py`'s `STATES`) → the record's abstract
  → a descriptive other title → the title when it reads like one → subjects). Long summaries
  scroll (`.m-plain`, `.is-scroll`).
- **Deep links:** `#bill=<key>`, `#state=<code>` (optionally `&q=`), `#q=<id>`; a bare `#q=` with
  no state goes to Govbot's search page, and `#download` to Govbot's Download page.
- **Downloads:** the catalog's rainbow pill (`#dl-cat`) downloads Govbot's pre-built
  `bills-<code>.csv` (fetched as a Blob so it keeps its name across sites), or builds a CSV of the
  filtered rows (`billsToCsv` / `csvCell`, BOM + CRLF, formula guard), matching Govbot's
  `build_site_slices.py` rules.
