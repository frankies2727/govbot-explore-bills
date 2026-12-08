# 🗺️ Govbot Explore Bills

**Explore every bill Govbot tracks across 56 jurisdictions (the 50 states, Congress, DC and the territories) plus the Chicago City Council: pick a state on the map, search and filter its bills, and open any bill for its sponsors, status, a plain-language summary and the official source.** Free, open source and nonpartisan. Built on [Govbot](https://getgovbot.org/), Chi Hack Night's open civic data.

### 👉 [explorebills.getgovbot.org](https://explorebills.getgovbot.org/) 👈

## ⚡ The short version

- 🔎 **Search everything.** One box for every bill in every place: bill numbers ("HB 1234"), words, sponsors and topics, forgiving of typos. Results show as you type; press Enter for the full results page ([search.html](https://explorebills.getgovbot.org/search.html)).
- 🗺️ **Pick a place.** A map of the states shaded by how many bills each has (or a list view), plus Congress, DC, the territories and Chicago.
- 🔎 **Search and filter.** Every state's bills by words, sponsor, topic, session, chamber and date.
- 📄 **Every bill explained.** Sponsors with party and seat, a status timeline, topics, a plain-language summary where the legislature publishes one, and a link to the official source.
- 🔗 **Share any bill.** Every bill has its own link (`#bill=<state~session~id>`).
- 📦 **Take the data.** Download a state's bills, or the bills you've filtered, as a spreadsheet (CSV).

## Where the data comes from

| What | From |
|---|---|
| Bills, topics, sponsors, flags, the CSV downloads | [Govbot](https://github.com/chihacknight/govbot), which builds them every 12 hours from its legislation datasets and publishes them at `getgovbot.org/dashboard/` |
| Each bill's full record (versions, documents, actions) | Govbot's data repos on GitHub (`govbot-data`, `govbot-history`), read when you open a bill |
| Illinois "What this bill is about" | The official "Synopsis as introduced" in each bill's full text on ilga.gov (`site/il_summaries.json`) |
| Michigan, Tennessee, Idaho and Louisiana summaries | The summary documents those legislatures publish: fiscal agency analyses, fiscal notes, statements of purpose and digests (`site/summaries/<state>.json`) |
| Upcoming hearings on a bill | [Govbot Public Hearings](https://publichearings.getgovbot.org/) |

Govbot's homepage, search and Download page keep reading Govbot's own files; this site owns only the page and the summaries it alone uses.

## How it's built

- `site/index.html` is the main page and `site/search.html` the search results page (plain HTML, CSS and JavaScript, no build step). The search runs in a Web Worker (`site/assets/search-worker.js`, matching in `search-core.js`) over per-place search files, loaded only when you search; `scripts/build_search_files.py` builds them (with each bill's latest action date) from Govbot's per-state bill files every time the site publishes. GitHub Pages serves `site/` (`.github/workflows/pages.yml`, on every push and after each refresh).
- The header, menu and footer are Govbot's, copied daily from `chihacknight/govbot` (`docs/theme/header.html` + `footer.html`) by `scripts/sync_shell.py`. Govbot's shared styles and scripts (`govbot.css`, `govbot-shell.js`, `govbot-utils.js`) load from Govbot's site by full address.
- `.github/workflows/refresh.yml` runs twice a day, after Govbot's builds: it downloads Govbot's bill lists for the five summarized states (`scripts/fetch_bills.py`), reads new summaries (`scripts/build_il_summaries.py`, `scripts/build_bill_summaries.py`) and commits them. A bill's summary never changes, so each run only reads new bills, a capped number at a time.

## Run it locally

```bash
python3 -m http.server -d site 8000          # then open http://localhost:8000
python3 scripts/test_build_il_summaries.py    # offline tests
python3 scripts/test_build_bill_summaries.py
python3 scripts/test_build_search_files.py
node --test scripts/*.test.js                 # the search matcher and worker
```

## History

This page was Govbot's **Explore Legislation** dashboard (`getgovbot.org/dashboard/legislation.html`, earlier `dashboard/index.html`). It moved here in December 2026, history kept, so it deploys in about a minute instead of waiting on Govbot's data pipeline. Its old address forwards here, links included.

## License

Code: MIT ([LICENSE](LICENSE)). The bill data is Govbot's, CC BY 4.0: credit "Govbot (Chi Hack Night)". Summaries are quoted from each legislature's own documents and link to them.

Accessibility: see [ACCESSIBILITY.md](ACCESSIBILITY.md).
