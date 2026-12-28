# Playing Oddbird

- **Scan a puzzle** to start a room. Sign in or create an account and the scanner opens automatically. Take a photo or upload a JPEG, PNG or WebP up to 30 MB.
- **Join a room** with a code or invite link. Guests just need a display name. If you choose to sign in, Oddbird brings you back to the invitation.

The home screen only shows puzzles you saved and rooms you entered. There is no public puzzle list.

Tap a clue or open square to type, tap a crossing again to switch direction, and use Tab or Shift+Tab to move between clues. On phones, tap an answer slot above the keys to jump to that letter. Drag with one finger to pan and pinch the grid to zoom. Phone play starts at 58%. Tap − once for 46%. On desktop, the starting zoom follows the available space beside the clues. Tall puzzles can scroll vertically on short screens to keep letters readable. Tap the percentage to restore automatic sizing. Open the player list to find a friend’s square.

Tap **Mark guess** beside the clue or press **?** while typing. Everyone sees the tentative clue in gold on the grid, or a direction tag beside the number in a crossword. The letters stay unchanged. At a crossing, the toolbar shows the other word’s direction and number, with a yellow **?** if it’s a guess. Tap it to switch words on the same square. Tap **Tentative** or press **?** again to clear just the selected word’s flag. The **Open** filter includes unfinished and tentative words. **Tentative** shows just the guesses.

**Map** shows the whole puzzle without cursors or selection highlights. The gold clue tags stay visible. Pinch to inspect it, choose **Fit** to see the entire grid again, or tap a square to resume play. When all squares are filled and no guesses remain, **View & save** also opens Map.

Choose **Save image** in Map at any time to export the entire grid as a PNG. Arrowwords include the definitions shown in Type or Print mode. Numbered crosswords include the grid and clue numbers. The browser creates the image locally without player names or a room code. On supported touch devices, use the system share sheet to save the image.

Grid answers always use the regular Hebrew letters כ, מ, נ, פ and צ. Oddbird converts final forms from the keyboard and clipboard, including in existing rooms. Clues and names keep their original spelling.

## Scan allowance

Each account gets **20 scans per month** across all devices. The allowance resets at midnight UTC on the first day of the month. The home screen shows how many scans remain. You can keep playing and joining rooms even after you reach the limit.

An upload counts once when Oddbird authorizes its first reading, even if you cancel or the reader fails. All the initial sheets count together. During the first hour, automatic rereads, manual retries and close-ups share a budget of **eight additional requests**. They use no extra monthly scans. Uploading the whole puzzle again starts a new scan.

## Choosing the OCR provider and model

Oddbird sends each scan directly to Anthropic by default. Only `ANTHROPIC_API_KEY` is needed. The server chooses one provider for every OCR mode. It never retries through the other provider, even if both keys exist. If the selected key is missing or the provider name is invalid, players can still enter clues by hand.

| `OCR_PROVIDER`       | Key                  | Optional model override | Default model                 |
| -------------------- | -------------------- | ----------------------- | ----------------------------- |
| `anthropic` or unset | `ANTHROPIC_API_KEY`  | `ANTHROPIC_MODEL`       | `claude-sonnet-5-6`           |
| `openrouter`         | `OPENROUTER_API_KEY` | `OPENROUTER_MODEL`      | `anthropic/claude-sonnet-5.6` |

Choose a model that accepts images and structured JSON output. Set these private variables in `.env.local` and restart `vp dev` for local use. For production, open the **oddbird** Worker in Cloudflare, add or edit a **Secret** under **Settings → Variables and Secrets**, then select **Deploy**. Worker secrets survive GitHub deployments.

To switch to OpenRouter, set its key and `OCR_PROVIDER=openrouter`. To switch back, set `OCR_PROVIDER=anthropic` or remove the provider override. Keep API keys out of source control and public variables.

## Reading a puzzle

- The browser detects line positions in strips to cope with page curvature. It estimates grid dimensions, clue cells, blocks, directions and the first letter of each answer. Physical indices always start at the upper left, including for Hebrew. A bent arrow stores its first letter separately from its answer direction.
- The Worker uses the selected model for all OCR. For arrowwords the browser separates the printed definitions, adjusts the contrast of each crop and packs 24 labeled crops per sheet. If a divider is unclear, the whole cell goes on the sheet with a request for both definitions. Up to four sheets are read at once. A 96-clue page normally takes four requests. A numbered crossword uses one full image. If grid detection fails, one request tries to recover the layout. Each close-up uses one request. Each request can incur a charge when a key is configured.
- For Hebrew clues, the reader uses the printed line ends and the surrounding words to identify a word split across two lines. It rejoins the word, keeps genuine hyphens and maqaf marks, and flags doubtful cases for review. This happens during the same scan. Existing rooms and hand edits keep their original text.
- Oddbird automatically rereads missing and uncertain definitions once, up to 192 per scan. It sends just the relevant arrowword crops when possible. A numbered crossword or an unclear layout needs the page again, with instructions to read only the flagged locations. A clean scan skips this step. If nothing was legible, retake the photo or enter the text by hand.
- **Check** shows one flagged clue at a time. Compare it with the print, even when both readings agree. If they differ, the changed part is highlighted. Tap **Use first** or **Use second**, or **Edit clue** to type a correction or take a close-up. **Undo** reopens the last choice. A failed reread keeps your first reading available.
- **All clues** lets you check the rest. **Grid** lets you fix cell types, arrows and dimensions. **Create room** becomes available when you confirm every flagged clue and the grid has no missing text, broken arrows or uncovered squares.
- Each upload is processed independently. The server does not look up a puzzle by its file size or fingerprint. The browser and Worker request uncached readings and the API returns `Cache-Control: private, no-store`. Room history and shared play persist independently of scanning. Repeated underscores representing one fill-in line display as a continuous rule. Two distinct blanks remain separate.
- General OCR can miss a letter, punctuation or an entire clue cell. Even an unflagged reading can be wrong. Tap the print thumbnail next to the active arrowword clue to enlarge the original. Compare the grid with the original page, especially when the page is cropped or angled. The editor supports rectangular grids up to 40 × 40 and up to two definitions per arrowword square.
- Uploaded arrowwords normally keep a JPEG of each clue cell alongside editable text. Use the type or image icon in a room to switch views. For numbered crosswords or an unmatched grid, a scaled page is retained instead. Images are capped to fit the room storage budget. Very low-resolution or oversized sets can fall back to text only. Crop out unrelated content before upload.

## Accounts, sharing and retention

Choose a display name when you sign up or join as a guest. Oddbird remembers it on this device. You can sign up with a password or, when account email is enabled, enter your display name and email address to get a magic link. Open the link within 10 minutes to finish creating your account and return to the scanner or invitation.

Players signed in on several devices appear once in the room. Friends see the cursor you moved most recently. Closing that device leaves the other one connected. Guests keep their identity on the same browser while they keep the same name and browser storage. Players with the same name on separate accounts or guest devices remain separate.

Better Auth runs in Convex. SvelteKit proxies `/api/auth` on the same origin for first-party cookies. For signed-in players the Worker reads the session, scan allowance and both lists in one request to Convex, then sends the private home page with `Cache-Control: private, no-store`. Guests skip that request. The Worker also answers a guest’s session check locally when the browser sends no Oddbird auth cookies.

- **Invite to room** gives anyone with the six-character code or link access to the same print, letters and live edits. Each cursor move renews presence. An idle visible tab renews every 30 seconds. Hidden tabs pause live updates and disappear from the player list after 45 seconds without a heartbeat. Returning restores the cursor and catches up on edits.
- **Rooms you joined** shows your 100 most recently visited active rooms hosted by other people across your signed-in devices. Oddbird imports up to six existing shortcuts for that account from each browser. Guests see up to 30 recent rooms in browser local storage. Guest history never transfers to an account. Removing a shortcut leaves the room and its letters intact.
- **Edit puzzle** is available to the original uploader. Use the pencil in **My puzzles** or next to the room title. Search by clue number or text, check the print and save corrections or a new name. Changes reach every copy. Each room keeps its answers and tentative marks. The grid, arrows and photos stay fixed once you open a room.
- **Share puzzle** in My puzzles gives a signed-in friend a blank copy with the original clues and print. Only the original uploader can issue that link. Opening the link shows a preview. Accepting twice returns the same room. My puzzles lists the 500 most recent copies. Signing out clears local account shortcuts.
- **Remove from library** closes your room. Removing the original also disables new copies. Friends retain existing copies. Removing the last copy deletes the saved board and images.
- **Account settings** lets you change your password or delete your account. Deletion requires your current password and explicit confirmation. If you joined by magic link and have no password, use password recovery to set one first. Deletion signs you out, removes your history and closes your rooms under the same rules as removing each copy.
- Saved puzzles expire after 14 days without a letter change across any copy. Older guest uploads expire after 48 hours without a letter change. Idle cursors and repeat writes do not extend the deadline. Each upload has an expiry job, backed by an hourly sweep that also gives older rooms a one-time 48-hour grace period.

### Account email

Set `RESEND_API_KEY` and `EMAIL_FROM` in your Convex deployment settings. Use a Resend sending key and a sender on a verified domain, such as `Oddbird <hello@example.com>`. Keep `SITE_URL` set to the app origin. Reopen the sign-in sheet to see the email options. Password sign-in works without these settings.

Email sign-in sends a one-use magic link valid for 10 minutes. Verified accounts sign in directly. If an existing account’s email is unverified, Oddbird asks for confirmation first. Choosing **Verify and sign in** verifies the address, removes the previous password and signs out existing sessions. Your account and puzzles stay intact. Choose **Use my password instead** to keep your password.

Password recovery sends a separate one-use link valid for 30 minutes. Setting a password confirms the address and revokes existing sessions. Both requests give the same response for known and unknown addresses. Delivery runs in a Convex action and the app never stores an email link in its job queue.
