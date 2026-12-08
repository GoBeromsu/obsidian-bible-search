# Multilingual Bible Search

Search Korean/English Bible verses and insert with configurable template format.

![Searching for John 3:16 in the Multilingual Bible Search modal and inserting it as a quote with a working [[John 3|John 3:16]] link, the Korean text and the English (ESV) text.](https://raw.githubusercontent.com/GoBeromsu/obsidian-bible-search/main/docs/assets/demo.webp)

## Features

- Search by book, chapter, and verse range in Korean or English.
- Insert Korean and English text side by side.
- Template variables `{bookKo}`, `{bookEn}`, `{chapter}`, `{range}`, `{versesKo}`, `{versesEn}`, as a blockquote or a callout.
- Korean versions GAE, KRV and NIR, English versions ESV and KJV, with optional verse numbers.

## Usage

1. Place the cursor in a note where the verse should go.
2. Run **Search verse** from the command palette.
3. Type a reference such as `John 3:16` or `요한복음 3:16-18`.
4. Select the verse to insert it using your template.

Type words from a verse (e.g. 태초에 말씀이, for god so loved the world) when no book matches; the plugin downloads the 개역한글 (KRV) or KJV/ESV text from bolls.life once per session and searches it fuzzily. Korean tolerates typos and missing spaces; English matches whole words in any order, word prefixes and small typos.

Settings: Korean and English version, format template, callout type, show verse numbers, append source line, and cache on or off.

## Installation

**Community plugins**: in Obsidian, open Settings → Community plugins → Browse, search for "Multilingual Bible Search", then install and enable it.

**Manual**: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/GoBeromsu/obsidian-bible-search/releases/latest) into `<vault>/<configDir>/plugins/multilingual-bible-search/`, then enable the plugin. `<configDir>` is your vault's configuration folder (`.obsidian` by default).

**Upgrading from the old id**: the plugin id changed from `obsidian-bible-search` to `multilingual-bible-search` before a Community listing, because ids may not contain "obsidian". If you installed it manually or through BRAT, reinstall it. Your settings stay in the old `obsidian-bible-search` folder, so re-enter them or copy its `data.json` into the new folder, then remove the old plugin.

## Network and sources

Verse text is fetched on demand from two public sites:

| Versions | Host |
|---|---|
| 개역개정 (GAE), 개역한글 (KRV), 새번역 (NIR) | `www.bskorea.or.kr` (Korean Bible Society) |
| ESV, KJV | `bolls.life` |

- **What is sent**: the version, book and chapter. Nothing from your notes is ever sent, and text-search words are matched locally, never sent. No analytics or telemetry.
- **When**: only on a user action. Picking a chapter fetches that one chapter; inserting a passage may fetch the same chapter in up to two more versions when your template uses `{versesKo}` or `{versesEn}`. The one bulk download is the text search index: the first phrase search in a session downloads one whole translation (KRV for Korean words, ESV or KJV for English, ~11 MB) from `bolls.life`. Nothing is prefetched.
- **Caching**: fetched chapters live in memory only, at most 20 chapters for 30 minutes, and are dropped when Obsidian closes or the cache is turned off. Verse text is never written to disk.
- **Text search index**: held in memory only, rebuilt each session (~11 MB download), never written to disk.
- **Rights**: KJV is public domain. ESV is © Crossway; 개역개정, 개역한글 and 새번역 are © 대한성서공회. Inserted passages end with a source line crediting the translation and site; turn it off with **Append source line**.

## Development

See the [dev contract](https://github.com/GoBeromsu/obsidian-boiler-template#dev-contract): `bun run dev`, `bun run build`, `bun run ci`.

## License

[MIT](LICENSE)
