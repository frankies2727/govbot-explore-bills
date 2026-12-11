<div align="center">

# 🗺️ Govbot Explore Bills

**Every bill in America's statehouses, in one place you can actually read.**

The 50 states · Congress · DC · the territories · the Chicago City Council

### [👉 Open explorebills.getgovbot.org](https://explorebills.getgovbot.org/)

[![Live site](https://img.shields.io/badge/live-explorebills.getgovbot.org-6CC4EE?style=for-the-badge)](https://explorebills.getgovbot.org/)
[![Bills tracked](https://img.shields.io/badge/bills-~300k-5EBD3E?style=for-the-badge)](https://explorebills.getgovbot.org/)
[![Data: CC BY 4.0](https://img.shields.io/badge/data-CC%20BY%204.0-FFB900?style=for-the-badge)](https://getgovbot.org/download/#data)
[![Code: MIT](https://img.shields.io/badge/code-MIT-973999?style=for-the-badge)](LICENSE)

Free · open source · nonpartisan · no sign-up · built on [Govbot](https://getgovbot.org/) by Chi Hack Night

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/readme/map-light.jpg">
  <img src=".github/readme/map-dark.jpg" alt="Explore Bills: a US map shaded by how many bills each state has, with New York picked and its three newest bills listed beside it" width="900">
</picture>

</div>

---

## ⏱️ In 30 seconds

| | |
|---|---|
| **What** | A free website for looking up any bill in any U.S. legislature. |
| **Who it's for** | Voters, reporters, advocates, students, staffers: anyone who wants to know what lawmakers are doing. |
| **What you get** | Who sponsored it, where it is now, what it's about in plain words, and the official source. |
| **Cost** | Nothing. No account, no ads, no tracking. |

---

## 🚀 Try it in 3 steps

1. **🗺️ Pick a place.** Click a state on the map, or a chip for Congress, DC, a territory or Chicago.
2. **🔎 Narrow it down.** Search by words, bill number, sponsor or topic. Filter by session, chamber or date.
3. **📄 Open a bill.** See its status, sponsors and summary. Share its link, or download the list as a spreadsheet.

---

## ✨ What you can do

<table>
<tr>
<td width="50%" valign="top">

### 🔎 Search every bill at once
One box for all ~300,000 bills. Try a bill number (`IL HB 1234`), a word (`housing`), a sponsor or a topic. It forgives typos, and results show while you type.

</td>
<td width="50%" valign="top">

<img src=".github/readme/search-dark.jpg" alt="Search results for housing in Illinois: 124 bills, each card with its number, title, latest action date, sponsors and topic" width="100%">

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src=".github/readme/catalog-dark.jpg" alt="Illinois's 13,249 bills in a table with search, topic filter, and a download button" width="100%">

</td>
<td width="50%" valign="top">

### 📚 Browse a whole state
Every bill a state has, newest first, 10 at a time. Filter by topic, session, chamber and date. Download them all, or just your filtered list, as a CSV.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 📄 Understand one bill
- 🧭 **Where it is:** a status timeline (introduced → committee → passed → governor)
- 👥 **Who's behind it:** sponsors with party and district
- 💬 **What it does:** a short summary in everyday words, written by a free AI model from the bill's own text (always labelled), with the official wording one tap away
- 🔗 **Share it:** every bill has its own link

</td>
<td width="50%" valign="top">

<img src=".github/readme/bill-dark.jpg" alt="An Illinois bill card: its summary, a status timeline at the committee stage, and its sponsors with party and district" width="100%">

</td>
</tr>
</table>

**Also:** 🌗 light and dark mode · 📱 works on phones · ⌨️ works with a keyboard alone · ♿ screen-reader names and 4.5:1 contrast ([ACCESSIBILITY.md](ACCESSIBILITY.md))

---

## 🔗 Handy links

| I want to… | Go to |
|---|---|
| Search all bills | [explorebills.getgovbot.org/search.html](https://explorebills.getgovbot.org/search.html) |
| See one state's bills | `explorebills.getgovbot.org/#state=il` (swap `il` for any state code) |
| Share one bill | the **Share this bill** button on its card |
| Get all the data | [Govbot's Download page](https://getgovbot.org/download/#data) |
| Find a hearing to testify at | [Govbot Public Hearings](https://publichearings.getgovbot.org/) |
| See who's on my ballot | [Know Your Ballot](https://knowyourballot.getgovbot.org/) |

---

## 📊 Where the data comes from

> [!NOTE]
> Nothing here is made up. Every bill and link comes from an official source. The AI summaries are labelled as AI, are written only from the bill's official words, and are thrown out if they mention a number, date or name the bill doesn't.

| What | Source |
|---|---|
| 🏛️ Bills, topics, sponsors, flags, CSVs | [Govbot](https://github.com/chihacknight/govbot), rebuilt every 12 hours |
| 🗂️ A bill's full record (versions, documents, actions) | Govbot's data repos on GitHub, read when you open a bill |
| 💬 Illinois summaries | The official "Synopsis as introduced" on ilga.gov |
| 💬 Michigan, Tennessee, Idaho, Louisiana summaries | Each legislature's own analyses, fiscal notes and digests |
| ✦ AI summaries and topics | A free model (qwen3:8b via Ollama) on GitHub's runners, reading the official summary, abstract or bill text |
| 📅 Upcoming hearings on a bill | [Govbot Public Hearings](https://publichearings.getgovbot.org/) |

---

## 🛠️ For developers

<details>
<summary><b>How it's built</b> (plain HTML, CSS and JavaScript, no build step)</summary>

<br>

- `site/index.html` is the main page; `site/search.html` is the search results page.
- Search runs in a Web Worker (`site/assets/search-worker.js`, matching in `search-core.js`), so typing never freezes. Its per-place files load only when you search. `scripts/build_search_files.py` builds them (with each bill's latest action date) from Govbot's per-state bill files every time the site publishes.
- GitHub Pages serves `site/` (`.github/workflows/pages.yml`, on every push and after each refresh).
- The header, menu and footer are Govbot's, copied daily from `chihacknight/govbot` by `scripts/sync_shell.py`. Govbot's shared styles and scripts load from Govbot's site by full address.
- `.github/workflows/ai-summaries.yml` runs twice a day on five free runners: Ollama reads each bill's official words and writes a plain-English summary and its topics into `site/ai/` (`scripts/build_ai_summaries.py`), newest bills first. No API key, no cost.
- `.github/workflows/refresh.yml` runs twice a day, after Govbot's builds: it reads new official summaries for the five summarized states (`scripts/fetch_bills.py`, `build_il_summaries.py`, `build_bill_summaries.py`) and commits them. A summary never changes, so each run reads only new bills.

</details>

<details>
<summary><b>Run it locally</b></summary>

<br>

```bash
python3 -m http.server -d site 8000          # then open http://localhost:8000
python3 scripts/test_build_il_summaries.py    # offline tests
python3 scripts/test_build_bill_summaries.py
python3 scripts/test_build_search_files.py
python3 scripts/test_build_ai_summaries.py
node --test scripts/*.test.js                 # the search matcher and worker
```

</details>

<details>
<summary><b>History</b></summary>

<br>

This page was Govbot's **Explore Legislation** dashboard (`getgovbot.org/dashboard/legislation.html`). It moved here in December 2026, history kept, so it deploys in about a minute instead of waiting on Govbot's data pipeline. Its old address forwards here, links included.

</details>

---

## 📜 License

- **Code:** MIT ([LICENSE](LICENSE))
- **Bill data:** Govbot's, CC BY 4.0. Credit "Govbot (Chi Hack Night)".
- **Summaries:** quoted from each legislature's own documents, with a link to each.

<div align="center">

Made with 💙 in Chicago by [Chi Hack Night](https://chihacknight.org/) volunteers · [Govbot](https://getgovbot.org/)

</div>
