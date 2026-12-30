// Set REFERENCE_SCREEN and REFERENCE_PRINT as in research/ocr/README.md.
// Run `vp exec node scripts/benchmark-photos.mjs` on an idle anonymous local backend.
// To compare revisions, pass --baseline on the old backend, then --resume
// SCREEN_CODE PHONE_CODE on the upgraded backend to verify those same rooms.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { createInterface } from "node:readline";
import { isDeepStrictEqual, parseEnv } from "node:util";
import { createCanvas } from "@napi-rs/canvas";
import { ConvexClient, ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { pageData } from "../research/ocr/page.mjs";
import { sample } from "../tests/fixtures/newspaper.ts";

const env = parseEnv(readFileSync(".env.local", "utf8"));
const url = env.PUBLIC_CONVEX_URL;
assert(
  /^http:\/\/127\.0\.0\.1:\d+$/.test(url) &&
    env.CONVEX_DEPLOYMENT?.startsWith("anonymous:") &&
    !env.CONVEX_DEPLOY_KEY &&
    !env.CONVEX_SELF_HOSTED_URL,
  "This benchmark requires an anonymous local Convex deployment.",
);
const backend = await fetch(`${url}/version`, {
  redirect: "error",
  signal: AbortSignal.timeout(3000),
});
assert(backend.ok, "Start the local Convex backend first.");
for (const name of ["REFERENCE_SCREEN", "REFERENCE_PRINT"]) {
  assert(process.env[name] && statSync(process.env[name]).isFile(), `Set ${name} to a local file.`);
}

// Reuse the app's exact crop and JPEG settings, without a browser or OCR calls.
registerHooks({
  resolve(id, ctx, next) {
    return next(id === "./scan" || id === "./puzzle" ? id + ".ts" : id, ctx);
  },
});
const { sourcesFor } = await import("../src/lib/sources.ts");
globalThis.document = { createElement: () => createCanvas(1, 1) };

const [mode, ...codes] = process.argv.slice(2);
assert(
  ((!mode || mode === "--baseline") && !codes.length) ||
    (mode === "--resume" && codes.length === 2),
);
const { rooms } = api;
const pages = ["screen", "phone"];
const start = Date.now() / 1000;
const client = new ConvexClient(url);
const http = new ConvexHttpClient(url);
try {
  for (const [i, page] of pages.entries()) {
    const { source, scan } = await pageData(page);
    const sources = sourcesFor(source, scan, sample);
    assert.equal(Object.keys(sources).length, 63);
    const code =
      codes[i] ?? (await client.mutation(rooms.create, { puzzle: { ...sample, sources } }));
    const { puzzle, roomId, groups } =
      mode === "--baseline"
        ? { puzzle: await client.query(rooms.load, { code }), groups: [] }
        : await client.query(rooms.open, { code });
    const { sources: preview, ...board } = puzzle;
    assert(
      isDeepStrictEqual(board, sample),
      "Expected the same synthetic board on both revisions.",
    );
    if (!mode) {
      assert.equal(Object.keys(preview).length, 1);
      assert(groups.length > 0, "Expected remaining crops on demand.");
    }
    const restored = { ...preview };
    // First view a single new clue, then switch to Print and fetch the rest.
    const indices = groups.map((_, index) => index);
    for (const batch of [indices.slice(0, 1), indices.slice(1)]) {
      if (!batch.length) continue;
      const photos = await http.mutation(rooms.photos, { code, roomId, groups: batch });
      assert.deepEqual(
        new Set(Object.keys(photos)),
        new Set(batch.flatMap((index) => groups[index])),
      );
      for (const [key, bytes] of Object.entries(photos)) {
        assert(!Object.hasOwn(restored, key));
        restored[key] = "data:image/jpeg;base64," + Buffer.from(bytes).toString("base64");
      }
    }
    assert.deepEqual(new Set(Object.keys(restored)), new Set(Object.keys(sources)));
    for (const key of Object.keys(sources)) {
      assert(restored[key] === sources[key], `${page} crop ${key} changed`);
    }
    if (mode === "--baseline") console.log(page, "local resume code", code);
    console.log(page, "all 63 crops identical,", groups.length, "on-demand groups");
    assert(await client.query(rooms.exists, { code })); // End marker for the CLI log stream.
  }
} finally {
  await client.close();
}

const logs = spawn("node_modules/.bin/convex", ["logs", "--jsonl", "--history"], {
  env: { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: "anonymous" },
  timeout: 10000,
});
const totals = {};
let page = 0;
try {
  for await (const line of createInterface({ input: logs.stdout })) {
    const { identifier, timestamp, usageStats: io } = JSON.parse(line);
    if (timestamp < start || !identifier.startsWith("rooms:") || !io) continue;
    if (identifier === "rooms:exists") {
      if (++page === pages.length) break;
      continue;
    }
    let key = pages[page] + " " + identifier;
    if (identifier === "rooms:photos") key += totals[key + " first"] ? " rest" : " first";
    const stats = (totals[key] ??= { calls: 0, dbRead: 0, dbWrite: 0, fileRead: 0, fileWrite: 0 });
    stats.calls++;
    stats.dbRead += io.databaseIoReadBytes;
    stats.dbWrite += io.databaseIoWriteBytes;
    stats.fileRead += io.storageReadBytes;
    stats.fileWrite += io.storageWriteBytes;
  }
} finally {
  logs.kill();
}
assert.equal(page, pages.length);
for (const name of pages) {
  const opening = totals[name + (mode === "--baseline" ? " rooms:load" : " rooms:open")];
  assert.equal(opening?.calls, 1);
  assert.equal(opening.fileRead, 0);
}
console.table(totals);
