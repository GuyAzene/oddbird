# Working on Oddbird

[Local demo](README.md#run-locally) · [Code map](docs/architecture.md#where-to-start-in-the-code) · [Checks](#checking-changes) · [Deployment](docs/deployment.md)

## Local development

Use [Vite+](https://viteplus.dev/) with the pinned pnpm version. CI uses Node 26.15.1 and Vite+ 1.3.0. Run `vp install --frozen-lockfile` from the repository root.

1. Run `vp run start` and leave it running. On first launch, Convex creates an anonymous local deployment. You can decline the optional AI files prompt.
2. When Convex asks for account settings, run `vp run setup:local` in a second terminal in the same directory. This sets the local site URL and generates a Better Auth secret. It preserves existing values. The first terminal resumes automatically.
3. Once Vite starts, open [127.0.0.1:5173](http://127.0.0.1:5173). Run `vp run demo` to create a fresh local room with [Pocket Arrows](tests/fixtures/minis.ts). Open the printed link in two browser profiles to try multiplayer.

On later runs, just use `vp run start`. The demo works without a hosting account, email delivery or an OCR provider.

## Optional services

| Feature                           | Configuration                                                                                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Automatic transcription           | Add `ANTHROPIC_API_KEY` to the ignored `.env.local`. For OpenRouter, set `OCR_PROVIDER=openrouter` and `OPENROUTER_API_KEY`. Restart the dev server.                |
| Model selection                   | Override `ANTHROPIC_MODEL` or `OPENROUTER_MODEL`. See [.env.example](.env.example) and [provider settings](docs/deployment.md#choosing-the-ocr-provider-and-model). |
| Magic links and password recovery | Configure [Resend in Convex](docs/deployment.md#account-email). Password sign-in works without email delivery.                                                      |

Keep the Convex values that first launch added to `.env.local`. With OCR enabled, the Worker sends the page or cropped clues to the selected provider. Scans and rereads can incur charges. Crop away personal details. Anyone with a room link or code can see the puzzle and edit its answers. See [sharing and retention](docs/guide.md#accounts-sharing-and-retention).

## Checking changes

```sh
vp run check       # Formatting, lint, TypeScript and Svelte diagnostics
vp test run        # Offline tests with synthetic fixtures
vp run ci          # Full checks, tests, build and Worker deployment dry run
```

The regular suite mocks the model providers. The [research guide](research/ocr/README.md) separates offline comparisons from optional billable experiments.

To test synchronization, leave `vp run start` running with no other players connected. Run the following in a second terminal. It creates temporary local rooms.

```sh
REALTIME_TEST_URL=http://127.0.0.1:3210 vp test run
```

For multiplayer changes, try crossing words, switching directions and marking a guess in two browser profiles. For layout changes, check a narrow phone viewport, the on-screen keyboard and desktop navigation. For clue changes, test both Hebrew and English.

## Reporting issues

Include the browser, device, puzzle type, language, steps to reproduce and expected result. Use a small example you made yourself. Keep local captures in the ignored `output/` directory. Leave real scans, newspaper transcriptions, room codes, share links and account details out of public reports.

Use the [private reporting process](SECURITY.md) for security concerns.
