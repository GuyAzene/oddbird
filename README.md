# Oddbird

Turn a newspaper crossword or arrowword into a private puzzle room. Take a photo, check the clues and send a friend the link. Each letter appears on both screens as you type.

[Play Oddbird](https://oddbird.azene.co/) · [Player guide](docs/guide.md) · [Architecture](docs/architecture.md) · [Contributing](CONTRIBUTING.md)

![Two players filling in Pocket Arrows. The active word is coral and a tentative clue is marked in gold.](docs/room.png)

- **Scan a puzzle.** Sign in to upload a photo. Each account gets [20 scans per calendar month](docs/guide.md#scan-allowance).
- **Check the print.** Oddbird rereads flagged clues automatically. Confirm those clues before opening the room. You can rename your upload or correct its clues later without resetting anyone’s answers.
- **Join as a guest.** Open an invite link or enter a room code and choose a display name. There’s no public puzzle catalog.
- **Play in either direction.** Hebrew and English clues, right-to-left grids, bent arrows and split clue cells are supported.
- **Mark a guess.** Press `?` to flag a whole word. A crossing keeps its own status. There’s no answer key or automatic grading.
- **Keep a copy.** Save the grid as a PNG, or sign in to give a friend a blank copy without revealing your answers.

## Run locally

Use [Vite+](https://viteplus.dev/) with the pinned pnpm version. CI uses Node 26.15.1 and Vite+ 1.3.0. Local play needs no hosting account, email provider or AI key.

```sh
git clone https://github.com/GuyAzene/oddbird.git
cd oddbird
vp install --frozen-lockfile
vp run start
```

**On first launch**, keep the first terminal open. Convex creates an anonymous local deployment. You can decline the optional AI files prompt. When Convex asks for account settings, run this in a second terminal in the same checkout.

```sh
vp run setup:local
```

This sets the local site URL and generates a secret for Better Auth. Existing values stay in place. The first terminal resumes automatically. Open [127.0.0.1:5173](http://127.0.0.1:5173). On later runs, just use `vp run start`.

### Try multiplayer without a scan

Once the app is running, run `vp run demo`. Open the printed link in two browser profiles, enter different names and type a letter. The command creates a fresh **local** room with the small puzzle pictured above.

### Optional services

| Feature                           | Configuration                                                                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Automatic transcription           | Set `ANTHROPIC_API_KEY` in the ignored `.env.local`. For OpenRouter, set `OCR_PROVIDER=openrouter` and `OPENROUTER_API_KEY`. Restart the dev server.          |
| Model selection                   | Override `ANTHROPIC_MODEL` or `OPENROUTER_MODEL`. See [.env.example](.env.example) and the [reader guide](docs/guide.md#choosing-the-ocr-provider-and-model). |
| Password recovery and magic links | Configure `RESEND_API_KEY` and `EMAIL_FROM` in Convex to enable email signup, sign-in and recovery. Password sign-in works without email delivery.            |

With OCR enabled, the Worker sends the page or cropped clues to the selected provider. Each scan or reread can incur charges. Crop away personal details. Anyone with a room link or code can see the puzzle and edit its answers. See [sharing and retention](docs/guide.md#accounts-sharing-and-retention).

## Development

```sh
vp run check       # Formatting, lint, TypeScript and Svelte diagnostics
vp test run        # Offline tests with synthetic fixtures
vp run ci          # Full checks, build and Worker deployment dry run
```

The app uses **SvelteKit** on **Cloudflare Workers**. **Convex** handles subscriptions, storage, account data and cleanup. [Deployment](docs/deployment.md) covers the GitHub integration and host-specific configuration. [Security](SECURITY.md) explains how to report a private issue.

No open-source license has been granted for this project.
