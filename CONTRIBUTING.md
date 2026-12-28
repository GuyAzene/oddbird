# Working on Oddbird

Start with the [local setup](README.md#run-locally). Use `vp` and the pinned pnpm version. The [architecture guide](docs/architecture.md) maps the import and multiplayer flows to the source files.

For a bug report, include the browser, device, puzzle type, language, steps, and what you expected to see. Use a small example you made yourself. Keep private scans, room codes, share links and account details out of public issues.

## Checking changes

- Run `vp run ci` from the repository root. This includes a Worker dry run.
- For multiplayer changes, use `vp run demo` and open the link in two browser profiles. Try crossing words, changing direction and marking a tentative word.
- For layout changes, check a narrow phone viewport, the on-screen keyboard and desktop navigation. For clue changes, test both Hebrew and English.
- Keep local captures and test data in the ignored `output/` directory. Avoid uploading a real newspaper page or its full transcription.

To run live synchronization tests against an otherwise idle local backend, start `vp run start` and use the following in another terminal. This creates temporary rooms.

```sh
REALTIME_TEST_URL=http://127.0.0.1:3210 vp test run
```

The normal suite uses synthetic fixtures and mocks the model providers. The [research guide](research/ocr/README.md) describes optional private inputs, offline comparisons and separate billable experiments.

Use the [private reporting process](SECURITY.md) for security concerns.
