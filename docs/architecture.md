# How Oddbird works

[Oddbird](../README.md) · [Code map](#where-to-start-in-the-code) · [Live edits](#multiplayer-database-io) · [Photo benchmarks](#loading-and-measuring-photos)

SvelteKit on Cloudflare Workers serves the app and handles scan requests. Once players enter a room, their browsers send edits directly to Convex. The vision model only participates during import.

```mermaid
flowchart LR
    A[Player A] <-->|letters and cursors| C[(Convex)]
    B[Player B] <-->|letters and cursors| C
    A -->|app, sign-in, scan| W[SvelteKit on Cloudflare Workers]
    B -->|app and sign-in| W
    W <-->|accounts, scan allowance and saved rooms| C
    W -->|optional image reading| O[Anthropic or OpenRouter]
    C -->|optional account email| E[Resend]
    C <--> F[Convex File Storage]
```

## Where to start in the code

| Follow a feature                           | Entry points                                                                                                                                              |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A printed clue becomes a playable word     | [Grid detection](../src/lib/scan.ts) → [Crop sheets](../src/lib/batches.ts) → [Transcription](../src/lib/reader.ts) → [Review](../src/lib/Review.svelte)  |
| A letter reaches another device            | [Room UI](../src/routes/room/%5Bcode%5D/+page.svelte) → [Client subscriptions](../src/lib/realtime.ts) → [Room queries and mutations](../convex/rooms.ts) |
| A scan counts toward the monthly allowance | [Worker endpoint](../src/routes/api/read/+server.ts) → [Account verification](../convex/http.ts) → [Scan transaction](../convex/scans.ts)                 |
| A puzzle is shared, edited or removed      | [Library](../convex/library.ts) → [Storage schema](../convex/schema.ts) → [Cleanup jobs](../convex/cleanup.ts)                                            |

## From photo to room

For a PDF, the browser loads a local copy of PDF.js on demand. The [page picker](../src/lib/PdfPicker.svelte) renders one page at a time and releases the PDF worker when closed. The [renderer](../src/lib/pdf.ts) preserves the native resolution of a single scanned image where possible and caps the longest edge at 2,200 pixels. Only the confirmed canvas enters the same grid detection and OCR path as a photo.

### Finding the grid

The browser detects grid lines in narrow strips to follow the curve of a photographed page. It estimates dimensions, blocks, clue cells and answer directions. Physical coordinates always start at the upper left, even for right-to-left Hebrew. A bent arrow stores the first letter's location separately from the direction of the rest of the word.

For arrowwords, the browser adjusts contrast and packs 24 labeled clue crops per sheet. An unclear divider keeps both clues together in a single crop. Up to four sheets run in parallel, so a 96-clue page typically takes four requests. Numbered crosswords and uncertain layouts use a full page instead.

The browser looks for rectangles of at least 2 × 2 squares with missing internal lines and photographic detail. A picture occupies the entire rectangle. Arrows can leave its edges, and the uploader checks each one. The same grid rules keep those squares out of answer paths and the server’s writable cells.

### Sign-in and account data

Scanning requires a signed-in account. [Auth return paths](../src/lib/authReturn.ts) let sign-in and magic links resume the scanner, room or shared puzzle. Guests can join a room directly.

Better Auth runs in Convex. SvelteKit proxies `/api/auth` on the same origin for first-party cookies. For signed-in players the Worker reads the session, scan allowance and both puzzle lists in one request to Convex, then serves the private home page with `Cache-Control: private, no-store`. Guests skip that request. The Worker also answers a guest’s session check locally when the browser sends no Oddbird auth cookies.

Magic link and password recovery requests give the same response for known and unknown addresses. Delivery runs in a Convex action. The app never stores an email link in its job queue.

### Authorizing a scan

The Worker sends the session cookie and scan metadata to Convex before calling the [vision provider](../src/lib/server/vision.ts). A transaction records each part once. Parallel sheets share an upload ID, so only the first authorized part counts toward the 20 scans per UTC calendar month. Cancellation and provider errors do not refund a scan. Each request can incur a provider charge. Without a configured provider the player can enter the clues manually.

Each upload gets a fresh reading. The browser and Worker request uncached readings, and the API returns `Cache-Control: private, no-store`. The server never looks up a puzzle by fingerprint. Room history and shared play persist separately.

### Checking uncertain clues

The reader matches text to cells and answer directions. For Hebrew, it uses the printed line ends and context to distinguish a word split across lines from a genuine hyphen or maqaf. [Blank rendering](../src/lib/blanks.ts) turns repeated underscores into one line and keeps distinct blanks separate.

The reader targets up to 192 missing or uncertain definitions in a second pass. It sends cropped sheets where possible. For full pages, it specifies the flagged locations and directions. Clean scans and completely unreadable pages skip this step. All rereads and close-ups share eight additional requests in the first hour. Convex allows only one matching full-page reread per upload.

Review keeps alternatives local and requires confirmation for every flag, including matching readings and failed retries. The [OCR experiments](../research/ocr/README.md) document the limits of automatic transcription. The [player guide](guide.md#scanning-a-puzzle) covers corrections.

## Multiplayer database I/O

### Letters and guesses

Every keystroke updates the local grid immediately and sends a single cell to Convex. The server applies that cell to the latest answer text in one [transaction](https://docs.convex.dev/database/advanced/occ). Two players can edit different squares in the same row at once and keep both changes.

Each room has its own compact answer document. Spaces separate squares, including gaps, so combining marks stay with their letter. The same document holds tentative clue indices. Letters have no associated player names or authorship history. Existing rooms convert old letter records atomically on the first changed answer or flag. The server checks playable squares against a bit mask on the puzzle. This keeps full definitions and photos out of repeated [subscription reads](https://stack.convex.dev/queries-that-scale).

### Presence and reconnection

Each cursor move renews presence. An idle visible tab renews it every 30 seconds. Each device holds a 45-second presence lease. A room membership stores a copy of the playable-square mask and a verified expiry deadline. A live cursor can move without rereading puzzle and room metadata until it approaches that deadline. A second device joining the same account switches cursor ordering to compare device timestamps. Closing or deleting a room revokes its leases in the same transaction.

Hidden tabs pause the live subscriptions. On return the client waits for fresh answers and players. After a long sleep, a signed-in device renews through the authenticated connection before sending edits. An open tab keeps the original room ID so a recycled invite code cannot redirect edits into another room.

### Puzzle revisions and expiry

Only the original uploader can correct the shared title and clue text. [The edit mutation](../convex/library.ts) checks ownership, room identity and the previous values of changed fields before updating the shared board and its revision in one transaction. Each visible client watches the revision and reloads the board only on a newer version. Letter and tentative edits stay on the separate answer document.

Each changed letter records a renewal deadline on that room. The shared puzzle's `expiresAt` is the earliest time cleanup should check again. The library and cleanup job can find the latest renewal across independent copies through the `by_puzzle_renewal` index. Removing a copy preserves its deadline for any remaining rooms. Accepting an invitation, marking a tentative answer or resending the same letter does not extend retention.

Each upload has a scheduled expiry job. An [hourly sweep](../convex/crons.ts) also gives older rooms a one-time 48-hour grace period. See [retention rules](guide.md#accounts-sharing-and-retention).

### Measuring live edits

With an otherwise idle local backend running, use `vp exec node scripts/benchmark-io.mjs` to compare database I/O across versions. It creates a local room with 222 letters, connects two players, and verifies live cursors, 20 individual letters and two simultaneous edits. It counts Convex database bytes including retries. Setup and initial room loads are excluded. Marking and confirming a word are measured separately. Pass `--five` for five players or `--legacy` to replay older clients that subscribe to letters alone. It uses no AI calls.

For example, one local run of [the benchmark](../scripts/benchmark-io.mjs) with `--five` on 30 December 2026 used **272,912 bytes** of database reads and writes, including one write retry. Marking and confirming a guess added **9,500 bytes**. All five clients received both simultaneous edits. These numbers describe the scripted sequence, including presence updates. The script runs at full speed and measures no network traffic or elapsed play time.

## Loading and measuring photos

Arrowwords normally keep a JPEG per clue cell. Numbered crosswords and unmatched grids keep a scaled page. Low-resolution or oversized sets can omit optional print crops. Each picture needs one continuous JPEG even when it has several arrows. The board loads these pictures together in a separate group so playing with typed clues can skip the rest of the print.

Opening a room reads the board and a list of available crops. The board can include the first clue’s JPEG up to 8 KiB. Convex [File Storage](https://docs.convex.dev/file-storage/store-files) holds the remaining JPEGs in up to eight groups. Each group keeps the exact bytes from the upload. A complete newspaper page loads only when opened.

The browser loads a group when its clue thumbnail is visible. Print requests all remaining groups together. Downloads stay in memory for that visit and use a separate HTTP connection so they cannot queue ahead of live edits. Convex verifies the invite, room ID and expiry for every batch. No permanent file URLs are exposed. Copies of the same puzzle share the files until final removal or expiry.

With the private `REFERENCE_SCREEN` and `REFERENCE_PRINT` image paths set and an idle anonymous backend, run `vp exec node scripts/benchmark-photos.mjs`. It creates two local rooms, checks every JPEG against the original upload and reports database and file bytes from Convex logs. It makes no OCR requests.

| Local 16 × 21 fixture | Previous opening DB read | New opening DB read | File reads on open | Total file reads for all 63 crops |
| --------------------- | -----------------------: | ------------------: | -----------------: | --------------------------------: |
| Screenshot            |                354,536 B |            13,082 B |                0 B |                         254,453 B |
| Phone photo           |                368,680 B |            13,096 B |                0 B |                         265,032 B |

These historical measurements cover only the board requests for the original private reference images. Each photo batch added 1,252 database bytes on these examples. [Convex counts database I/O and file egress separately](https://docs.convex.dev/production/state/limits). Opening a room also starts the live player, board revision and answer subscriptions.

## Compatibility and migrations

Keep the current Convex backend when rolling back the frontend. It understands earlier formats for both letters and photos. Tabs using the old room loader can still play but may need a refresh to see all the printed clues.

To upgrade existing prints on a deployment, run `vp exec convex run --deployment <target> photos:migrate '{"dryRun":true}'` first, then repeat with `false`. Each transaction reads back and compares every JPEG before replacing the old document. A repeat run skips converted sets. This preserves the original room IDs, letters, copies and expiry.
