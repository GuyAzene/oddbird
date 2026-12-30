# Oddbird

I built Oddbird so my friends and I could solve our newspaper’s weekly Hebrew arrowword together. Start with a photo or PDF of a crossword or arrowword, check the clues and share a private link. Friends can join without an account and see each letter as you type.

[Open Oddbird](https://oddbird.azene.co/) · [Try it locally](#run-locally) · [Player guide](docs/guide.md) · [Architecture](docs/architecture.md)

<p align="center">
  <img src="docs/images/home.jpg" width="24%" alt="Oddbird on a phone, with options to scan a puzzle or join a room">
  <img src="docs/images/room.jpg" width="72%" alt="Two players in Sunday Mini. One is filling in Come back, the other has selected They count down, and a yellow question mark flags WEASEL as a guess.">
</p>

## How it works

Oddbird uses TypeScript and SvelteKit on Cloudflare Workers, with Convex for real-time updates and storage.

- **Reading the page.** The browser [reconstructs the grid](src/lib/scan.ts), including bent arrows and split clues. The [OCR pipeline](src/lib/reader.ts) handles English and right-to-left Hebrew, rereads uncertain clues and asks you to check them against the print.
- **Playing together.** Each keystroke sends [one cell to Convex](convex/rooms.ts). Two people can edit the same row at once. Marking a word as a guess leaves the words crossing it unchanged.
- **Loading photos.** Fetching printed clues on demand reduced the initial database read from **369 kB to 13 kB** for [one photographed 16 × 21 puzzle](docs/architecture.md#loading-and-measuring-photos).

## Run locally

Install [Vite+](https://viteplus.dev/) to try multiplayer without an account or API key.

```sh
git clone https://github.com/GuyAzene/oddbird.git
cd oddbird
vp install --frozen-lockfile
vp run start
```

In a second terminal in the same directory, run `vp run setup:local` when Convex asks for account settings. Once Vite is ready, run `vp run demo`.

Open the link in two browser profiles and choose different names. Select **Garden scissors** in one, type `SHEARS` and watch the other grid fill in.

[Development and tests](CONTRIBUTING.md) · [OCR experiments](research/ocr/README.md) · [Deployment](docs/deployment.md) · [Security](SECURITY.md)

No open-source license has been granted for this project.
