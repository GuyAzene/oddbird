# Getting Oddbird as close as possible to the printed puzzle

27 December 2026 · OCR research · [Measurements](results.json) · [Method and rerun guide](README.md)

**Use Claude Sonnet 5.6 on small groups of individually cropped definitions. Keep the original printed clue visible as the source of truth.** On the supplied Hebrew puzzle, this configuration matched the reference on all 96 definitions in four fresh runs. When a lower-resolution copy hid fine detail, even Sonnet confidently changed two symbols. The product should let friends start playing without approving 96 machine readings.

The experiment covers **one Hebrew issue**, photographed and captured on screen, plus a synthetic English control. The four clean results show repeatability on this issue. Future weekly issues remain untested. No production settings changed.

## What changed the result

These are counts of exactly matching definitions after Oddbird's blank conversion and trimming. Each answer must connect to the correct clue cell, first letter square and direction. A pair of scores means two fresh reads of the same page, each with four parallel requests. Times and costs below are for the phone input.

| Reader and layout                     | Phone / 96 | Screenshot / 96 | English / 16 |    Phone time |   USD per phone |
| ------------------------------------- | ---------: | --------------: | -----------: | ------------: | --------------: |
| Current Gemini 3.7 + 3.8 Flash        |         88 |              88 |           16 |        18.0 s |           0.017 |
| Local Tesseract, separate clues       |         60 |              74 |           13 |         2.5 s |               0 |
| Gemini 3.7 Flash, separate clues      |         86 |              89 |           16 |         8.7 s |           0.015 |
| Gemini 4 Hydrogen, separate clues     |     95, 94 |          95, 94 |           16 |   10.5–12.5 s |     0.060–0.061 |
| Gemini 4 Carbon, separate clues       |     96, 95 |              94 |           16 |   12.5–13.0 s |           0.075 |
| **Claude Sonnet 5.6, separate clues** | **96, 96** |      **96, 96** |       **16** | **8.4–9.4 s** | **0.063–0.064** |
| Sonnet 5.6, one contrast sheet        |         96 |               — |            — |        22.0 s |           0.046 |
| Hydrogen, one contrast sheet          |         94 |              95 |            — |        22.1 s |           0.041 |

The **model choice** made the biggest observed difference. Using the existing contrast sheet with Sonnet already gave 96/96 once on the phone. Splitting the same page into four parallel requests brought the measured read time under ten seconds on both captures, at about two cents extra per page over one Sonnet request. The crop experiment changes multiple variables together. Cropping alone did not reliably help Flash. Only the original two Gemini passes together are the current app.

On all four Hebrew Sonnet runs with separate clues, all eight definitions containing blanks matched. Sonnet marked one correct clue uncertain on the first phone run and two on the second. Neither screenshot run had warnings. Across the experiment, 66 successful OpenRouter calls reported **$0.9867** total. Times exclude capture, initial grid detection, Worker transit and room creation. Production times and prices can vary.

## Why approving the yellow flags still leaves mistakes

The baseline phone pass recorded 20 character edits across 1,663 reference code points. The two models made identical errors on five of the eight incorrect definitions. All five passed without a warning.

| Definition | Effect                                                                 |
| ---------: | ---------------------------------------------------------------------- |
|          5 | The vowel mark over the vav disappeared.                               |
|         34 | A familiar spelling replaced an unusual one.                           |
|         50 | One letter changed in a two-word clue.                                 |
|         58 | The approximate equality sign became an equals sign and a blank moved. |
|         84 | The blank and the word changed places.                                 |

On the screenshot, seven of eight mistakes escaped review. One of the seven was a dash variant. A second metric equating typographic quotes, dashes and ellipses gives **88/96 on phone and 89/96 on screen**. It leaves spelling, vowel marks, punctuation meaning, blank position and symbols intact. Approving every suggested correction could still leave either puzzle wrong.

[FaithC4](https://aclanthology.org/2026.findings-emnlp.1368/) documents a tendency for vision models to rewrite unusual text. An [archival extraction study, section 4.3.2](https://arxiv.org/html/2612.16771v1) also found errors under unanimous model agreement. Neither measures Hebrew arrowwords. In Oddbird both readers receive the same estimated number of definitions per cell. They share a blind spot before they see any letters.

## A lower-resolution counterexample

I reduced the long edge of the phone image from 2,000 to 1,280 pixels. The scanner still matched the entire reference grid and all 96 arrows, and reported **0.970** grid confidence. The divider in cell 259 could no longer be isolated reliably. The individual-crop experiment stopped. Running the same single-sheet Sonnet method as the 96/96 phone control gave **94/96**.

- In definition 58, `≈` became `=`.
- In definition 85, `?...` became `!...`.

Sonnet flagged five other definitions. Both incorrect symbols went unflagged. A character error rate of 0.12% still produced a flawed puzzle. A better prompt cannot restore lost information with certainty.

## Three automatic checks worth adding

### 1. Account for every answer run

Both original inputs matched the 16-column, 21-row board, 273 writable squares, 63 clue cells, 33 split cells, 13 bent arrows and 96 paths. The [grid confidence calculation](../../src/lib/scan.ts) measures support for grid lines. At 640 pixels it still reported 1.00 on a screenshot with the wrong clue and arrow counts. At ±3° extra rotation the phone's local detector found no grid. No paid layout fallback was tested for those rotations.

I deliberately removed one arrow at a time from the 33 split cells. Each simulated reading returned nonempty text matching the surviving count. The [current draft validator](../../src/lib/proof.ts) accepted **58 of 66** damaged boards. A crossing answer often keeps every square covered.

The [new experiment](stress.mjs) independently enumerates each maximal horizontal and vertical run of at least two open cells. It matches paths by the cells they cover and requires each exactly once. It detected **all 66 deletions** and passed the intact page. Use this rule for layouts with that convention. Publications with bars, partial runs or one-letter answers need their own rules.

Swapping the upper and lower arrow assignments in each of the 33 split cells fooled both tests **33 times out of 33**. A valid path can still have the wrong definition. Keep an explicit upper/lower identifier with each crop. Locate the tail where the arrow meets the cell edge and follow the bend to the first square. Compare that evidence with the detected divider. [The current detector](../../src/lib/scan.ts) infers the order from the sequence of sides it examines. If two assignments remain plausible, show just that cell with the two highlighted paths.

### 2. Compare blanks with the ink

A [connected-component detector](blanks.mjs) found **10/10** horizontal blanks in each original view with zero extra lines. [A second check](positions.mjs) compares the order of visible ink and rules. It matched all eight blank-bearing Hebrew definitions in both images, including two pairs of blanks and a prefix attached directly to a blank. It also matched all four English cases after accounting for quotation marks as visible ink. These checks were developed on this material.

At 1,024 pixels the screenshot yielded nine matching lines, one miss and two extras. A divider can resemble a blank. The position check distinguishes a blank at the beginning, middle or end, but cannot locate it between specific words. Use disagreements to request a closer look at the pixels. Never fix punctuation or rewrite a word solely to satisfy the detector.

Keep one continuous rule as one token (`__`), render it as a single line, and keep two separated rules as two tokens. Preserve [logical Unicode order](https://www.unicode.org/reports/tr9/) in storage. Use direction-aware rendering and check the result with real RTL punctuation and digits.

### 3. Keep the best source through room creation

[The current import](../../src/lib/reader.ts) caps the long edge at 2,200 pixels before cropping. Analyze the grid on a smaller copy and map its coordinates back to the original photo for OCR and display. Retain a little surrounding context for arrows. Check clipping, legibility and the consistency of the grid and the divider separately. An ambiguous divider should fall back to its whole cell while other definitions continue.

[Review](../../src/lib/Review.svelte) displays a replacement close-up using a temporary URL. The room still receives the old source map. [Source packing](../../src/lib/sources.ts) can also shrink or omit the entire map. [Room creation](../../src/lib/proof.ts) clears uncertainty and the [Convex validator](../../convex/rooms.ts) rejects uncertain imported clues. The [room](../../src/routes/room/%5Bcode%5D/+page.svelte) defaults to the transcription.

Preserve the latest legible crop and any unresolved mismatch with its slot. The client and server should distinguish a playable printed clue from a verified transcription. Keep restricted source images in the private room, independently of OCR requests. For larger images use [Convex file storage with access checked on each request](https://docs.convex.dev/file-storage/serve-files) and remove superseded files. Avoid publishing access URLs or storing the whole newspaper by default.

## The flow I would ship

1. **Scan once.** Detect orientation, grid and arrows locally. If the grid is unstable, try deskewing before asking for a whole-page retake.
2. **Read automatically.** Send four groups of 24 definition crops in parallel to [Sonnet 5.6 via OpenRouter](https://openrouter.ai/anthropic/claude-sonnet-5.6). Use unique slot IDs, one result per ID, and a literal-copy prompt. Verify ID coverage, direction and counts in code. [Structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs) enforce response shape. Limit retries to failed groups or suspect cells. The current [Worker limit](../../cloudflare.config.ts) is eight requests per minute per IP, so four groups use half that budget.
3. **Open a playable board with one tap.** On mobile, put the original printed crop in the active clue strip by default when literal fidelity matters. Keep the typed reading available for zoom, navigation and accessibility. Show the whole split cell with the relevant half highlighted when necessary. Anyone can compare the source immediately. Corrections can happen while playing.
4. **Ask only when the game would be blocked.** For ambiguous paths, show a local two-choice arrow overlay. For unreadable text, request a close-up of the highlighted cell or accept manual entry. Keep the other 95 readings. A fresh upload starts a fresh read. Retaining the current room's print is separate from reusing a prior OCR response.

This preserves a playable version even when the machine is unsure. Showing the original text only helps when the crop is legible and linked to the right path. A requirement that **every editable string** be certified exact would still need authoritative source text or human verification.

## What would change this recommendation

- **Blind trial.** Start with 20–30 different weekly issues for development and reserve different issues for evaluation. Include genuine English and Hebrew phone photos, other publishers, glare, folds, perspective, odd spellings, mixed numbers, split cells and numbered crosswords. Have two people transcribe independently and reconcile differences against the print. Keep all captures of one issue in the same partition. Freeze the pipeline before scoring.
- **Alternatives.** Compare tiled Sonnet with its cheaper one-sheet version. Also try [HeOCR's Hebrew printed-line recognizer](https://huggingface.co/HeOCR/heocr-reader-table) and, if a separate provider is acceptable, [Cloud Vision document OCR](https://docs.cloud.google.com/vision/docs/detecting-fulltext) on unlabeled tiles. It [supports Hebrew](https://docs.cloud.google.com/vision/docs/languages) and returns [symbol locations and confidence](https://docs.cloud.google.com/vision/docs/reference/rest/v1/AnnotateImageResponse). Use the boxes to check glyphs and order. [HeOCR's phone study](https://heocr.org/en/which-tool.html) shows how much reading order affects whole-page error. These alternatives were researched only.
- **Release metric.** Count fully correct puzzles, including layout and every character, among those opened without intervention. Report that alongside the percentage opened untouched, source-only clues, missed errors, correction taps, retakes, cost and time. This follows the [risk and coverage principle](https://arxiv.org/abs/1705.08500). Include failed imports in overall coverage.
- **Evidence for trust.** Even with independent 99.9% accurate definitions, a 96-clue puzzle would have about a 90.8% chance of being exact. Real errors cluster, so measure whole pages directly. With zero failures in 299 independent, representative automatically accepted issues, the [one-sided 95% upper bound](https://jhanley.biostat.mcgill.ca/c607/ch08/zero_numerator.pdf) on the failure rate is just under 1%. Repeating these two images cannot supply that evidence.
