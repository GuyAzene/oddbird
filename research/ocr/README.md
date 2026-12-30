# Oddbird OCR experiments

[Accuracy study](REPORT.md) · [Cost comparison](COSTS.md) · [Measurements](results.json) · [Current scan pipeline](../../docs/architecture.md#from-photo-to-room)

How much detail does a vision model need to transcribe a Hebrew arrowword exactly? The December 2026 study compared a phone photo and a digital copy of the same puzzle. It tested how cropping, resolution and the number of clues per request affected accuracy, latency and cost. The results describe that puzzle and the versions tested.

These experiments live outside the application. The regular test suite never calls OCR providers. The lab has no OCR response cache. The standard live runner calls [the app's OpenRouter adapter](../../src/lib/server/vision.ts) directly. The historical scores reflect the prompt and models used at the time. New runs use the current prompt. The browser, Worker and Convex are outside this measurement. Node canvas processing can differ slightly from a phone browser.

## Inputs and environment

Run from the project root with the pinned pnpm installation through Vite+. The recorded environment used Node 26.15.1, Vite+ 1.3.0 and Tesseract 5.5.6. The public [Hebrew fixture](../../tests/fixtures/newspaper.ts) has original sample text on the same 16 × 21 grid. The study used a separate human transcription checked against both captures. The images and transcription stay private.

Run the scoring tests and verify the saved numerical evidence with no keys or images.

```sh
vp install --frozen-lockfile
vp test run research/ocr/metrics.test.mjs
```

### Optional local inputs

To compare an actual Hebrew scan, supply a matching image and an absolute path in `REFERENCE_HEBREW`. The UTF-8 JSON file must contain an array of 96 nonempty strings in the fixture's `sample.clues` order, with one string per definition. Use `__` for one continuous blank. Keep private inputs outside the checkout or in the ignored `output/private/` directory. The runner validates the file before any paid request and uses its contents only for scoring.

| Variable            | Local input                                                                           |
| ------------------- | ------------------------------------------------------------------------------------- |
| `REFERENCE_HEBREW`  | Private transcriptions matching both Hebrew captures                                  |
| `REFERENCE_PRINT`   | Phone JPEG (study size 1500 × 2000)                                                   |
| `REFERENCE_SCREEN`  | Screenshot PNG (study size 2076 × 2578)                                               |
| `REFERENCE_ENGLISH` | Optional rendering of the 7 × 7 [Pocket Arrows puzzle](../../tests/fixtures/minis.ts) |

```sh
export REFERENCE_HEBREW="$PWD/output/private/clues.json"
export REFERENCE_PRINT="$PWD/output/private/phone.jpg"
export REFERENCE_SCREEN="$PWD/output/private/screenshot.png"
# Optionally set REFERENCE_ENGLISH to a local image path.
vp test run research/ocr/metrics.test.mjs
vp exec node --experimental-strip-types research/ocr/stress.mjs
vp exec node --experimental-strip-types research/ocr/blanks.mjs
vp exec node --experimental-strip-types research/ocr/positions.mjs
```

Each image integration test runs only when its matching inputs are set. The English case uses the public English text. The three standalone scripts above use both Hebrew images. The stress runner needs only the images and compares geometry after rotation, downsampling and JPEG recompression. It also checks intentionally altered paths with placeholder text. The two blank checks additionally use the private transcription.

### Local Tesseract

Install the Tesseract CLI with English and save [the best Hebrew language model](https://github.com/tesseract-ocr/tessdata_best/blob/main/heb.traineddata) as `heb.traineddata` in `HEB_DATA`. The tested file had SHA-256 `dbaa827aea6bc21215638447f17783a1004987c2d0bf5573d111fee397abdae5`. The runner pads each isolated definition with 12 white pixels, runs [single-block segmentation](https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html) with the LSTM engine, disables system and frequency dictionaries and removes bidi controls inserted by OCR. This is one local configuration.

```sh
export HEB_DATA="$PWD/output/ocr-lab/tessdata"
vp exec node --experimental-strip-types research/ocr/run.mjs phone local
vp exec node --experimental-strip-types research/ocr/run.mjs screen local
```

### Live runs cost money and send crops to OpenRouter

Export `OPENROUTER_API_KEY` in the calling shell. The `--paid` argument is required for the live modes. Each command performs a new read. Choose `phone`, `screen` or `english`. Use `SHOW_MISSES=1` to see incorrect hypotheses on stderr for a local audit. The standard output contains scores, ID counts, elapsed time and reported costs. Keep any transcript debugging local.

```sh
vp exec node --experimental-strip-types research/ocr/run.mjs phone current --paid
vp exec node --experimental-strip-types research/ocr/run.mjs phone tiles anthropic/claude-sonnet-5.6 24 --paid
vp exec node --experimental-strip-types research/ocr/run.mjs phone sheet anthropic/claude-sonnet-5.6 --paid
MAX_EDGE=1280 vp exec node --experimental-strip-types research/ocr/run.mjs phone sheet anthropic/claude-sonnet-5.6 --paid
```

- `current` reproduces the historical Gemini baseline from the original study. It sends one color sheet to `google/gemini-3.8-flash` and one reversed contrast sheet to `google/gemini-3.7-flash`, then runs the original merge logic with contrast first. The measured board fits the production limit of 64 clue cells per sheet. This research mode assumes both calls succeed.
- `sheet` sends only the reversed contrast sheet to the selected model. One label may have two definitions.
- `tiles` checks the detected arrows and requires a divider for cells with two arrows, using the production detector on a 202 × 204 patch. It rescales each cell to 288 pixels wide, removes a small margin, separates halves, rescales local green-channel levels and assigns one ID per definition. It packs groups of 24 into four-column JPEG sheets at 0.97 quality, in physical order. Each request receives the image and the app's existing transcription instructions. All content labels are withheld. A missing divider halts this research run to avoid scoring the wrong crop. The app design should recover at cell level.
- The other tested tile models were `google/gemini-3.7-flash`, `google/gemini-4-hydrogen` and `google/gemini-4-carbon`. [Image token allocation](https://aistudio.google.com/docs/media-resolution) can affect detail. The comparison used provider defaults and did not isolate that variable.
- No lookup by file hash or content occurs. The runner uses the app's `Cache-Control: no-store` and `X-OpenRouter-Cache: false` headers. [Response caching](https://openrouter.ai/docs/guides/features/response-caching) and [provider data retention](https://openrouter.ai/docs/guides/features/zdr) are separate considerations. Provider retention settings were not independently verified.

## How to read the results

`results.json` holds 27 completed runs. It records no raw model responses, secret keys or input images. Each completed request reports a cost, which is summed across the 66 successful calls. One preliminary invalid invocation passed the CLI flag as a model ID and returned HTTP 400. It yielded no measurement. The argument parser was fixed before the successful Flash tile trials. No provider invoice was checked.

The runner checks board dimensions, direction, blocks, ordered clue cells and every ordered arrow tuple against the reference before OCR. This prevents scoring a different board as though it had the right structure. The separate stress results include local detection failures. Reference text is used only for evaluation. The prompt already reflected previous project work with this puzzle, so this is a development comparison.

[Scoring](measure.mjs) uses the key (physical cell, first answer square, direction). Array positions in the score lists start at 1. Puzzle cell indices start at 0. All successful requests returned every expected ID exactly once. The experiment measured the resulting strings for expected slots. The historical request logs omit the count of extra strings within a label. The current runner reports `countMismatches` separately for future runs.

- `exact` counts equality after trimming and [canonical blank conversion](../../src/lib/blanks.ts). This measures what players get after import. Raw underscore formatting, individual line wraps and original font shapes are outside the score. `blankExact` requires the whole blank-bearing clue to match.
- `typographyEquivalent` also accepts NFC-equivalent strings and a small listed set of quote, dash and ellipsis variants. `content` lists the remaining differences. No spelling normalization, punctuation deletion or removal of Hebrew marks is allowed.
- `review` lists suggested or missing slots. `silent` contains wrong slots outside that list. `pair.sameWrong` counts identical nonempty errors by the two current readers. For Tesseract no confidence model was evaluated, so its warning counts are not comparable.
- `edits` sums per-clue Levenshtein distance over Unicode code points, including spaces. `cerPercent` divides by the reference length and multiplies by 100. [OCR-D](https://ocr-d.de/en/spec/ocrd_eval.html) instead defines its character unit as an NFC grapheme cluster. Exact clues and fully correct boards remain the primary outcomes.
- The blank pattern uses `T` for visible print and `_` for one physical line. For example, `T__` means ink followed by two distinct lines. The first English position test ignored quote-only text and matched two of four. Treating visible punctuation as ink brought it to four of four. This adjustment needs testing on unseen material.
- The OCR trials, geometry perturbations, blank checks and deliberately broken boards answer separate questions. Never combine them into a single accuracy percentage.
