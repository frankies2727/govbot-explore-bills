# Accessibility

Govbot Explore Bills exists so that anyone can find and understand the bills their legislature is working on. "Anyone" includes people who use a screen reader, a keyboard, zoom, voice control or reduced motion, and people on an old phone or a slow connection.

## Our goal

We aim to meet [WCAG 2.2](https://www.w3.org/TR/WCAG22/) Level AA. That is a target, not a claim: no formal accessibility audit has been done, so we don't say the site conforms.

## What the site does today

- **Keyboard:** the first stop is a "Skip to content" link past the header and its menus. The menus, the state catalog and each bill's card open and close with the keyboard, and Escape closes them.
- **Search by keyboard:** "/" jumps to the search box, the arrow keys move through results, Enter opens one and Escape clears the box. The number of results is announced politely and shown in the page title.
- **Maps have a list:** the map of the states has a "List view" with every jurisdiction as a card.
- **No dimmed text:** body and secondary text use the full-contrast text colour in both light and dark themes, and links use a colour chosen for contrast.
- **Motion:** the first bill you open plays a short book animation; it's skipped when your device asks for reduced motion, and so are the pulsing highlights.
- **Data in plain formats:** any state's bills, or the ones you've filtered, download as a spreadsheet (CSV).
- **Phones:** the page works at phone width without sideways scrolling.

## Supported environments

| What | How we check it |
|---|---|
| Chrome and Edge (Chromium), on phone and desktop screen sizes | Automated browser checks on changes, in both themes |
| Reduced motion | Checked when an animation changes |
| Firefox and Safari | Expected to work; not tested on every change |
| Screen readers (VoiceOver, NVDA, TalkBack, JAWS) | **Not yet tested regularly.** Reports from screen-reader users are especially welcome. |

## Known limitations

- **The map is visual.** Use "List view" instead.
- **Government documents aren't ours.** Bills, summaries and PDFs from legislatures belong to them, and some aren't accessible. Where we can, we show a plain-language summary on the page with a link to its source.

## Report a barrier

If something on the site gets in your way, please tell us. You don't need to tell us anything about yourself or your disability, and you don't need to send a screenshot.

- **Email:** [chn.govbot@gmail.com](mailto:chn.govbot@gmail.com)
- **GitHub:** [open an issue](https://github.com/frankies2727/govbot-explore-bills/issues/new) and say it's an accessibility barrier.

It helps to say what you were trying to do.

## How we respond

- We aim to reply within a week.
- Each report becomes a public issue labelled `accessibility`. Anything identifying you stays out of it.
- We tell you when it's fixed, or why it can't be fixed yet and what to do meanwhile.

## For contributors, people and coding agents alike

Before calling a change done, check that it works with the keyboard alone (with a visible focus outline), gives every control and image a name a screen reader can read, keeps text at 4.5:1 contrast or better in both themes, respects reduced motion, and works at phone width without sideways scrolling. These are part of question 3 in [CLAUDE.md](CLAUDE.md).

Last reviewed: December 4, 2026.
