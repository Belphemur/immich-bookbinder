# Bundled fonts

The faces the themes and the app UI use, so nothing loads from a font CDN: Newsreader, Source Serif 4 and
Manrope (book pages), Instrument Sans and JetBrains Mono (app UI, small print). All are under the SIL Open
Font License; the `OFL-*.txt` files must ship with them.

`fonts.css` and the WOFF2 files are the Google Fonts CSS2 output for these families, split by script, with
local file names. The web app imports `@bookbinder/pages/fonts.css`; the server build copies this folder to
`dist/fonts` and the renderer serves it to Chromium. A theme with a new font needs its files, its
`@font-face` rules and its licence here.
