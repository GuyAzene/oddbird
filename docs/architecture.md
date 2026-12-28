# How Oddbird works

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

## From photo to room

1. Scanning requires a signed-in account. [Auth return paths](../src/lib/authReturn.ts) let sign-in and magic links resume the scanner, room or shared puzzle. Email signup requires a display name. Guests can join a room directly.
2. The browser scales the image and looks for grid lines, blocks, arrows and clue cells in [scan.ts](../src/lib/scan.ts). For arrowwords, [batches.ts](../src/lib/batches.ts) packs clue crops into labeled sheets. Numbered crosswords and unclear layouts use the page.
3. Before calling the vision provider, the [read endpoint](../src/routes/api/read/+server.ts) sends the session cookie and scan metadata to Convex. [Convex](../convex/http.ts) verifies the account. A [single transaction](../convex/scans.ts) per request records each part once. Parallel sheets share an upload ID, so only the first authorized part counts toward the 20 scans per UTC calendar month. Cancellation and provider errors do not refund a scan. Without a configured provider the player can fill in the clues manually.
4. [reader.ts](../src/lib/reader.ts) aligns the text with cells and answer directions. A second pass targets flagged definitions using cropped sheets or, for a page, a list of locations and directions. All rereads and close-ups share eight requests in the first hour. Convex allows only one matching full-page reread per upload. [Review](../src/lib/Review.svelte) keeps the alternatives local and requires confirmation for every flag, including matches and failed retries.
5. [rooms.ts](../convex/rooms.ts) creates a private room. [realtime.ts](../src/lib/realtime.ts) connects each browser to Convex. A player can invite collaborators into the room or share a blank copy from their library.

See the [player guide](guide.md) for input controls, account email, expiration and deletion. The [OCR research notes](../research/ocr/README.md) describe offline comparisons and optional paid runs.

## Multiplayer database I/O

Every keystroke updates the local grid immediately and sends a single cell to Convex. The server applies that cell to the latest answer text in one [transaction](https://docs.convex.dev/database/advanced/occ). Two players can edit different squares in the same row at once and keep both changes.

Each room has its own compact answer document. Spaces separate squares, including gaps, so combining marks stay with their letter. The same document holds tentative clue indices. Letters have no associated player names or authorship history. Existing rooms convert old letter records atomically on the first changed answer or flag. The server checks playable squares against a bit mask on the puzzle. This keeps full definitions and photos out of repeated [subscription reads](https://stack.convex.dev/queries-that-scale).

Keep the current Convex backend when rolling back the frontend. It understands earlier formats for both letters and photos. Tabs using the old room loader can still play but may need a refresh to see all the printed clues.

Each device holds a 45-second presence lease. A room membership stores a copy of the playable-square mask and a verified expiry deadline. A live cursor can move without rereading puzzle and room metadata until it approaches that deadline. A second device joining the same account switches cursor ordering to compare device timestamps. Closing or deleting a room revokes its leases in the same transaction.

Only the original uploader can correct the shared title and clue text. [The edit mutation](../convex/library.ts) checks ownership, room identity and the previous values of changed fields before updating the shared board and its revision in one transaction. Each visible client watches the revision and reloads the board only on a newer version. Letter and tentative edits stay on the separate answer document.

Hidden tabs pause the live subscriptions. On return the client waits for fresh answers and players. After a long sleep, a signed-in device renews through the authenticated connection before sending edits. An open tab keeps the original room ID so a recycled invite code cannot redirect edits into another room.

Each changed letter records a renewal deadline on that room. The shared puzzle's `expiresAt` is the earliest time cleanup should check again. The library and cleanup job can find the latest renewal across independent copies through the `by_puzzle_renewal` index. Removing a copy preserves its deadline for any remaining rooms. Accepting an invitation, marking a tentative answer or resending the same letter does not extend retention.

With an otherwise idle local backend running, use `vp exec node scripts/benchmark-io.mjs` to compare database I/O across versions. It creates a local room with 222 letters, connects two players, and verifies live cursors, 20 individual letters and two simultaneous edits. It counts Convex database bytes including retries. Setup and initial room loads are excluded. Marking and confirming a word are measured separately. Pass `--five` for five players or `--legacy` to replay older clients that subscribe to letters alone. It uses no AI calls.

## Loading and measuring photos

Opening a room reads the board and a list of available crops. The board can include the first clue’s JPEG up to 8 KiB. Convex [File Storage](https://docs.convex.dev/file-storage/store-files) holds the remaining JPEGs in up to eight groups. Each group keeps the exact bytes from the upload. A complete newspaper page loads only when opened.

The browser loads a group when its clue thumbnail is visible. Print requests all remaining groups together. Downloads stay in memory for that visit and use a separate HTTP connection so they cannot queue ahead of live edits. Convex verifies the invite, room ID and expiry for every batch. No permanent file URLs are exposed. Copies of the same puzzle share the files until final removal or expiry.

With the private `REFERENCE_SCREEN` and `REFERENCE_PRINT` image paths set and an idle anonymous backend, run `vp exec node scripts/benchmark-photos.mjs`. It creates two local rooms, checks every JPEG against the original upload and reports database and file bytes from Convex logs. It makes no OCR requests.

| Local 16 × 21 fixture | Previous opening DB read | New opening DB read | File reads on open | Total file reads for all 63 crops |
| --------------------- | -----------------------: | ------------------: | -----------------: | --------------------------------: |
| Screenshot            |                354,536 B |            13,082 B |                0 B |                         254,453 B |
| Phone photo           |                368,680 B |            13,096 B |                0 B |                         265,032 B |

These historical measurements cover only the board requests for the original private reference images. Each photo batch added 1,252 database bytes on these examples. [Convex counts database I/O and file egress separately](https://docs.convex.dev/production/state/limits). Opening a room also starts the live player, board revision and answer subscriptions.

To upgrade existing prints on a deployment, run `vp exec convex run --deployment <target> photos:migrate '{"dryRun":true}'` first, then repeat with `false`. Each transaction reads back and compares every JPEG before replacing the old document. A repeat run skips converted sets. This preserves the original room IDs, letters, copies and expiry.
