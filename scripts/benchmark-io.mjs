// Run `vp exec node scripts/benchmark-io.mjs` alongside an otherwise idle anonymous
// `vp run start`. Use --five for five clients or --legacy for older clients.
// Creates a local room. Excludes setup, photo crops and the 222 seed writes.
// Replays at full speed to compare database bytes across revisions.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { parseEnv } from "node:util";
import { ConvexClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { gridFor } from "../src/lib/puzzle.ts";
import { sample } from "../tests/fixtures/newspaper.ts";

const legacy = process.argv.includes("--legacy");
const env = parseEnv(readFileSync(".env.local", "utf8"));
const url = env.PUBLIC_CONVEX_URL;
assert(
  url === "http://127.0.0.1:3210" &&
    env.CONVEX_DEPLOYMENT?.startsWith("anonymous:") &&
    !env.CONVEX_DEPLOY_KEY &&
    !env.CONVEX_SELF_HOSTED_URL,
  "This benchmark requires an anonymous local Convex deployment on port 3210.",
);
const backend = await fetch(`${url}/version`, {
  redirect: "error",
  signal: AbortSignal.timeout(3000),
});
assert(backend.ok, "Start the local Convex backend first.");

const { rooms } = api;
const grid = gridFor(sample);
const cells = grid.entries.flatMap((_, cell) => (grid.empty(cell) ? [cell] : []));
// Keep the last square occupied so the packed letters span the whole board.
const seed = [...cells.slice(0, 221), cells.at(-1)];
const secret = () => crypto.randomUUID().replaceAll("-", "");
const count = process.argv.includes("--five") ? 5 : 2;
const clients = Array.from({ length: count }, () => new ConvexClient(url));
const latest = clients.map(() => new Map());
const cursors = clients.map(() => new Map());
const states = [];
async function until(ready, message) {
  const deadline = Date.now() + 3000;
  while (!ready()) {
    assert(Date.now() < deadline, message);
    await wait(2);
  }
}
function seenByAll(cell, value) {
  return until(
    () => latest.every((letters) => letters.get(cell) === value),
    `Clients did not converge on cell ${cell}`,
  );
}

let start;
try {
  const code = await clients[0].mutation(rooms.create, { puzzle: sample });
  const guests = ["אורי", "נועה", "דוד", "גיא", "הדר"].slice(0, count).map((name) => ({
    code,
    name,
    token: secret(),
    ...(legacy ? {} : { guestKey: secret() }),
  }));
  const ids = [];
  const pulse = (i, cell) => clients[i].mutation(rooms.pulse, { ...guests[i], cell });
  const leave = (i) => clients[i].mutation(rooms.leave, { code, token: guests[i].token });
  function write(i, cell, value) {
    return clients[i].mutation(rooms.write, {
      code,
      cell,
      value,
      ...(legacy ? {} : { token: guests[i].token, roomId: guests[i].roomId }),
    });
  }

  // Returning guests keep the same identities under fresh tab tokens.
  if (!legacy) {
    for (const i of clients.keys()) ids[i] = await pulse(i, null);
    assert.equal(new Set(ids).size, count);
  }
  for (const [i, cell] of seed.entries()) await write(i % 2, cell, "א");
  if (!legacy) {
    for (const i of clients.keys()) {
      await leave(i);
      guests[i].token = secret();
    }
  }

  start = Date.now() / 1000;
  for (const [i, client] of clients.entries()) {
    const opened = await client.query(legacy ? rooms.load : rooms.open, { code });
    assert(opened);
    const id = await pulse(i, cells[i]);
    if (!legacy) assert.equal(id, ids[i]);
    ids[i] = id;
    client.onUpdate(rooms.players, { code }, (rows) => {
      cursors[i] = new Map(rows.map(({ id, cell }) => [id, cell]));
    });
    if (legacy) {
      client.onUpdate(rooms.exists, { code }, (exists) => assert(exists));
      client.onUpdate(rooms.letters, { code }, (rows) => {
        latest[i] = new Map(rows.map(({ cell, value }) => [cell, value]));
      });
    } else {
      guests[i].roomId = opened.roomId;
      client.onUpdate(rooms.play, { code, roomId: opened.roomId }, (state) => {
        assert(state, "Benchmark room disappeared");
        states[i] = state;
        latest[i] = new Map(state.cells.split(" ").flatMap((v, cell) => (v ? [[cell, v]] : [])));
      });
    }
  }
  await seenByAll(seed.at(-1), "א");
  for (const letters of latest) assert.equal(letters.size, 222);
  for (let i = 0; i < 24; i++) await pulse(i % count, cells[i % count]);
  for (const cell of cells.slice(222, 242)) {
    await pulse(0, cell);
    await write(0, cell, "ב");
    await seenByAll(cell, "ב");
    await until(() => cursors.every((map) => map.get(ids[0]) === cell), "Cursor update missed");
  }
  await Promise.all([write(0, cells[0], "ג"), write(1, cells[1], "ד")]);
  await seenByAll(cells[0], "ג");
  await seenByAll(cells[1], "ד");
  assert.deepEqual(latest[0], latest[1]);
  assert.equal(latest[0].size, 242);
  assert.equal(cursors[0].get(ids[1]), cells[1]);

  if (!legacy) {
    const clue = grid.entries[cells[0]].words[0];
    for (const tentative of [true, false]) {
      await clients[0].mutation(rooms.setTentative, {
        code,
        roomId: guests[0].roomId,
        token: guests[0].token,
        clue,
        tentative,
      });
      await until(
        () => states.every((s) => (s.tentative ?? []).includes(clue) === tentative),
        "Clients did not converge on the tentative clue",
      );
    }
  }
  for (const i of clients.keys()) await leave(i);
  await until(() => cursors.every((players) => !players.size), "Cursors not cleared");
  // End marker after the final subscription refresh.
  await clients[0].query(rooms.activeCodes, { codes: [code] });
} finally {
  await Promise.all(clients.map((client) => client.close()));
}

// The local CLI only logs function names, not room codes. Reject overlapping
// activity instead of silently reporting bytes for another room.
const logs = spawn("node_modules/.bin/convex", ["logs", "--jsonl", "--history"], {
  env: { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: "anonymous" },
  timeout: 10000,
});
const open = legacy ? "rooms:load" : "rooms:open";
const play = legacy ? "rooms:letters" : "rooms:play";
const totals = {};
const flags = {};
let measuringFlags = false;
let complete = false;
try {
  for await (const line of createInterface({ input: logs.stdout })) {
    const { identifier, timestamp, usageStats, willRetry } = JSON.parse(line);
    if (timestamp < start || !identifier.startsWith("rooms:") || !usageStats) continue;
    if (!totals[open] && identifier !== open) continue;
    if (identifier === "rooms:activeCodes") {
      complete = true;
      break;
    }
    if (identifier === "rooms:setTentative") measuringFlags = true;
    if (identifier === "rooms:leave") measuringFlags = false;
    const table = measuringFlags ? flags : totals;
    const stats = (table[identifier] ??= { calls: 0, retries: 0, read: 0, written: 0 });
    if (willRetry) stats.retries++;
    else stats.calls++;
    stats.read += usageStats.databaseIoReadBytes;
    stats.written += usageStats.databaseIoWriteBytes;
  }
} finally {
  logs.kill();
}
assert(complete, "Missing benchmark end marker");
const functions = [open, play, "rooms:players", "rooms:pulse", "rooms:write", "rooms:leave"];
if (legacy) functions.push("rooms:exists");
assert.deepEqual(Object.keys(totals).sort(), functions.sort());
assert.equal(totals[open].calls, count);
assert.equal(totals["rooms:pulse"].calls, 44 + count);
assert.equal(totals["rooms:write"].calls, 22);
assert.equal(totals["rooms:leave"].calls, count);
if (!legacy) {
  assert.deepEqual(Object.keys(flags).sort(), [play, "rooms:setTentative"]);
  assert.equal(flags["rooms:setTentative"].calls, 2);
}
function bytes(table) {
  return Object.values(table).reduce((sum, x) => sum + x.read + x.written, 0);
}
console.log(
  legacy ? "Legacy clients" : `${count} returning guests with live letters and tentative clues`,
);
console.table(totals);
console.log(
  "Database I/O in bytes excluding initial board loads",
  bytes(totals) - bytes([totals[open]]),
);
if (!legacy) {
  console.table(flags);
  console.log("Additional database I/O for marking and confirming one clue", bytes(flags));
}
