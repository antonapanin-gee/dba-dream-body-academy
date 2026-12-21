# Vendored libraries (served same-origin, loaded only on «Скачать PDF»)

| File | Package | Version | License | sha256 (first 16) |
|---|---|---|---|---|
| `pdf-lib.esm.min.js` | [pdf-lib](https://github.com/Hopding/pdf-lib) `dist/pdf-lib.esm.min.js` + a `// @ts-nocheck` first line | 1.17.1 | MIT (`LICENSE-pdf-lib.md`) | `73a977e81a111e19` |
| `fontkit.esm.js` | [@pdf-lib/fontkit](https://github.com/Hopding/fontkit) `dist/fontkit.umd.min.js`, wrapped as an ES module (`// @ts-nocheck` + 2 lines added at the top, 1 at the end) | 1.1.1 | MIT (`LICENSE-fontkit.md`) | `9e9a625044fe0a11` |

Fonts: `assets/fonts/PTSans-Regular.ttf`, `PTSans-Bold.ttf` — PT Sans by ParaType, SIL Open Font License 1.1
(`assets/fonts/OFL-PT-Sans.txt`), from Google Fonts (v18), cut down to ~31 KB each with fonttools
(Latin, Latin-1, Cyrillic, punctuation, −, №, ₽; no hinting):

    pyftsubset PTSans-Regular.ttf --unicodes="U+0020-007E,U+00A0-00FF,U+0400-045F,U+2010-2027,U+2030-203A,U+2116,U+2212,U+20BD,U+2022" \
      --layout-features='kern' --no-hinting --desubroutinize --name-IDs='*' --name-languages='*' --output-file=PTSans-Regular.ttf

Why vendored and not esm.sh: the files are fixed (no third party can change what runs next to the user's
data), and the browser tests route every esm.sh request to the supabase stub.
