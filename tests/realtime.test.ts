/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { createCanvas } from "@napi-rs/canvas";
import { expect, it, vi } from "vite-plus/test";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import { sample } from "./fixtures/newspaper";
import { mini } from "./fixtures/minis";
import { expectPhotos, newspaperWithPhotos, photo } from "./fixtures/photos";
import { gridFor, type Puzzle } from "../src/lib/puzzle";
import { createRoom, connectRoom, type Room, type Session } from "../src/lib/realtime";
import { nameError } from "../src/lib/displayName";

const modules = import.meta.glob("../convex/**/*.ts");
const rooms = api.rooms;

it("preserves the original clue photos and accepts bent arrows and numbered crosswords", async () => {
  const t = convexTest(schema, modules);
  const imports: [Puzzle, Record<string, string>?][] = [
    [{ ...sample, sources: { "0": photo } }, { "0": photo }],
    [{ ...mini, sources: { page: photo } }],
    [{ ...sample, sources: { "0": createCanvas(1536, 1536).toDataURL("image/jpeg") } }],
  ];
  for (const [puzzle, preview] of imports) {
    const code = await t.mutation(rooms.create, { puzzle });
    await expectPhotos(t, code, puzzle, preview);
  }
});

it("returns only requested photo groups and rejects invalid or repeated group numbers", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const puzzle = newspaperWithPhotos();
  const code = await t.mutation(rooms.create, { puzzle });
  const { roomId, groups } = await expectPhotos(t, code, puzzle, { "0": photo });
  const read = (groups: number[]) => t.mutation(rooms.photos, { code, roomId, groups });
  const files = await read([2, 0]);
  expect(Object.keys(files).sort()).toEqual([...groups[2], ...groups[0]].sort());
  for (const indices of [[], [0, 0], [-1], [0.5], [groups.length], [0, groups.length]]) {
    await expect(read(indices)).rejects.toThrow("Invalid photo groups");
  }
});

it("requires reviewed clue text, valid neighboring arrows and complete coverage for imports", async () => {
  const t = convexTest(schema, modules);
  const clue = { cell: 2, start: 1, dir: "left" as const, text: "Two letters" };
  const puzzle = { ...sample, rows: 1, cols: 3, clues: [clue], sources: { "2": photo } };
  await t.mutation(rooms.create, { puzzle });
  for (const [change, reason] of [
    [{ text: "  " }, /uncertain clue/],
    [{ uncertain: true }, /uncertain clue/],
    [{ cell: null }, /arrow/],
    [{ start: 0 }, /arrow/],
    [{ dir: "right" }, /arrow/],
    [{ dir: "down" }, /belong to an answer/],
  ] as const) {
    await expect(
      t.mutation(rooms.create, { puzzle: { ...puzzle, clues: [{ ...clue, ...change }] } }),
    ).rejects.toThrow(reason);
  }
});

it("rejects invalid, unmatched and oversized source images", async () => {
  const t = convexTest(schema, modules);
  for (const [key, value, reason] of [
    ["page", "data:image/png;base64,AAAA", /JPEG/],
    ["page", "data:image/jpeg;base64,AAAA", /JPEG/],
    ["1", photo, /matching clue/],
    ["page", photo.repeat(1000), /too large/],
  ] as const) {
    await expect(
      t.mutation(rooms.create, { puzzle: { ...sample, sources: { [key]: value } } }),
    ).rejects.toThrow(reason);
  }
});

it("keeps edits in their own puzzle and lets anyone with its code clear a letter", async () => {
  const t = convexTest(schema, modules);
  const code = await t.mutation(rooms.create, { puzzle: sample });
  const other = await t.mutation(rooms.create, { puzzle: sample });
  expect(code).toMatch(/^[A-Z2-9]{6}$/);
  expect(await t.query(rooms.load, { code })).toEqual(sample);
  await t.mutation(rooms.write, { code, cell: 1, value: "א" });
  await t.mutation(rooms.write, { code, cell: 3, value: "ב" });
  await t.mutation(rooms.write, { code, cell: 3, value: "ג" });
  await t.mutation(rooms.write, { code, cell: 1, value: "" });
  expect(await t.query(rooms.letters, { code })).toEqual([{ cell: 3, value: "ג" }]);
  expect(await t.query(rooms.letters, { code: other })).toEqual([]);
});

it("keeps legacy moves, heartbeats, edits and subscription reads under 3 KiB on a full newspaper", async () => {
  vi.useFakeTimers();
  try {
    // A single board read or a scan of the old letter rows exceeds this budget.
    const t = convexTest({ schema, modules, transactionLimits: { bytesRead: 3072 } });
    const code = await t.mutation(rooms.create, { puzzle: sample });
    const grid = gridFor(sample);
    const filled = grid.entries.flatMap((_, cell) =>
      grid.empty(cell) ? [{ cell, value: "מ" }] : [],
    );
    const player = { code, name: "נועם", token: "c".repeat(32) };
    for (const edit of filled) await t.mutation(rooms.write, { code, ...edit });
    for (const cell of [filled[0].cell, filled.at(-1)!.cell, filled.at(-1)!.cell]) {
      await t.mutation(rooms.pulse, { ...player, cell });
    }
    expect(await t.query(rooms.letters, { code })).toEqual(filled);
    expect(await t.run(({ db }) => db.query("answers").unique())).toBeTruthy();
    expect(await t.run(({ db }) => db.query("letters").first())).toBeNull();
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});

it("keeps two guests' edits, flags, cursors and live queries under 3 KiB read per call", async () => {
  vi.useFakeTimers();
  try {
    // convex-test also counts reading the previous document on each replace/patch.
    const t = convexTest({ schema, modules, transactionLimits: { bytesRead: 3072 } });
    const code = await t.mutation(rooms.create, { puzzle: sample });
    const grid = gridFor(sample);
    const guests = ["אורי", "נועה"].map((name, i) => ({
      code,
      name,
      token: "ab"[i].repeat(32),
      guestKey: "cd"[i].repeat(32),
    }));
    const ids: string[] = [];
    for (const guest of guests) ids.push(await t.mutation(rooms.pulse, { ...guest, cell: null }));
    expect(ids[0]).not.toBe(ids[1]);

    // Keep the last playable square occupied so the letters span the whole page.
    const cells = grid.entries.flatMap((_, cell) => (grid.empty(cell) ? [cell] : []));
    const filled = [...cells.slice(0, 221), cells.at(-1)!];
    const expected: string[] = [];
    for (const [i, cell] of filled.entries()) {
      const token = guests[i % 2].token;
      await t.mutation(rooms.write, { code, cell, value: "א", token });
      expected[cell] = "א";
    }
    expect(await t.query(rooms.play, { code })).toEqual({ cells: expected.join(" ") });
    for (const [i, guest] of guests.entries()) {
      for (const cell of [cells[i], cells[221 + i], cells[221 + i]]) {
        expect(await t.mutation(rooms.pulse, { ...guest, cell })).toBe(ids[i]);
      }
    }
    const players = await t.query(rooms.players, { code });
    expect(players.map(({ cell }) => cell)).toEqual(cells.slice(221, 223));
    const cell = cells[221];
    const clue = grid.entries[cell].words[0];
    const token = guests[0].token;
    await t.mutation(rooms.write, { code, cell, value: "ב", token });
    expected[cell] = "ב";
    await t.mutation(rooms.setTentative, { code, token, clue, tentative: true });
    expect(await t.query(rooms.play, { code })).toEqual({
      cells: expected.join(" "),
      tentative: [clue],
    });
    expect(await t.query(rooms.play, { code: "MISSING" })).toBeNull();
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});

it("upgrades a full room atomically, keeping letter boundaries, photos and progress", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const clues = Array.from({ length: 40 }, (_, row) => ({
    cell: null,
    dir: "right" as const,
    start: 40 * row,
    text: "Across",
  }));
  const puzzle = { ...mini, blocks: [], clues, rows: 40, cols: 40, sources: { page: photo } };
  const code = await t.mutation(rooms.create, { puzzle });
  const legacy = Array.from({ length: 1600 }, (_, cell) => ({
    cell,
    value: cell === 0 ? "ךּ" : cell === 1599 ? "𐐀" : "א",
  }));
  await t.run(async ({ db }) => {
    const meta = await db.query("puzzles").unique();
    await db.patch("puzzles", meta!._id, { playable: undefined });
    const room = await db.query("rooms").unique();
    await db.patch("rooms", room!._id, { filled: legacy.length });
    for (const row of legacy) await db.insert("letters", { ...row, code });
  });
  legacy[0].value = "כּ";
  expect(await t.query(rooms.letters, { code })).toEqual(legacy);
  await expect(t.mutation(rooms.write, { code, cell: 9, value: " " })).rejects.toThrow();
  expect(await t.run(({ db }) => db.query("answers").first())).toBeNull();
  await Promise.all([
    t.mutation(rooms.write, { code, cell: 8, value: "" }),
    t.mutation(rooms.write, { code, cell: 9, value: "ף" }),
  ]);
  legacy[9].value = "פ";
  expect(await t.query(rooms.letters, { code })).toEqual(legacy.filter(({ cell }) => cell !== 8));
  await expectPhotos(t, code, puzzle);
  await t.run(async ({ db }) => {
    expect(await db.query("rooms").unique()).toMatchObject({ filled: 1599 });
    expect(await db.query("answers").unique()).toBeTruthy();
    expect(await db.query("letters").first()).toBeNull();
    expect((await db.query("puzzles").unique())?.playable?.byteLength).toBe(200);
  });
});

it("accepts unfinished boards, but rejects malformed grids, clue edits and invalid letter writes", async () => {
  const t = convexTest(schema, modules);
  const grid = { ...sample, rows: 2, cols: 3, blocks: [2], clues: [] };
  await t.mutation(rooms.create, { puzzle: grid });
  const puzzle = { ...grid, clues: [{ cell: 0, dir: "right" as const, text: "", start: 1 }] };
  const code = await t.mutation(rooms.create, { puzzle });
  for (const cell of [0, 2, 6, -1, 1.1]) {
    await expect(t.mutation(rooms.write, { code, cell, value: "A" })).rejects.toThrow("open cell");
    await expect(
      t.mutation(rooms.pulse, { code, cell, name: "Anna", token: "a".repeat(32) }),
    ).rejects.toThrow("open cell");
  }
  await expect(t.mutation(rooms.write, { code, cell: 1, value: "ABC" })).rejects.toThrow();
  await expect(t.mutation(rooms.create, { puzzle: { ...puzzle, blocks: [1] } })).rejects.toThrow();
  await expect(t.mutation(rooms.create, { puzzle: { ...puzzle, rows: 99 } })).rejects.toThrow();
});

it("requires a chosen name on entry while keeping legacy players connected", async () => {
  const t = convexTest(schema, modules);
  const code = await t.mutation(rooms.create, { puzzle: sample });
  const player = { code, token: "a".repeat(32), cell: 1 };
  for (const name of [" ", "Guest", " gUeSt ", "\u200b", "x".repeat(33)]) {
    await expect(t.mutation(rooms.pulse, { ...player, name })).rejects.toThrow(nameError);
  }
  expect(await t.query(rooms.players, { code })).toEqual([]);
  const legacy = { ...player, name: "Guest" };
  const id = await t.run(({ db }) =>
    db.insert("players", { ...legacy, color: 0, expires: Date.now() + 45_000 }),
  );
  expect(await t.mutation(rooms.pulse, { ...legacy, cell: 3 })).toBe(id);
  await t.mutation(rooms.leave, { code, token: player.token });
  await expect(t.mutation(rooms.pulse, legacy)).rejects.toThrow(nameError);
  await t.mutation(rooms.pulse, { ...player, name: " חן " });
  expect(await t.query(rooms.players, { code })).toEqual([expect.objectContaining({ name: "חן" })]);
});

it("keeps cursor tokens private and expires only guests whose heartbeat stopped", async () => {
  vi.useFakeTimers();
  try {
    const t = convexTest(schema, modules);
    const code = await t.mutation(rooms.create, { puzzle: sample });
    const a = { code, token: "a".repeat(32), name: "A", cell: 1 };
    const b = { code, token: "b".repeat(32), name: "B", cell: 3 };
    const id = await t.mutation(rooms.pulse, a);
    await t.mutation(rooms.pulse, b);
    const players = await t.query(rooms.players, { code });
    expect(players).toHaveLength(2);
    expect(players[0]).not.toHaveProperty("token");
    expect(players[0].color).not.toBe(players[1].color);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await t.mutation(rooms.pulse, { ...a, cell: 7 })).toBe(id);
    await vi.advanceTimersByTimeAsync(20_000);
    await t.finishInProgressScheduledFunctions();
    expect(await t.query(rooms.players, { code })).toEqual([
      expect.objectContaining({ id, name: "A", cell: 7 }),
    ]);
    await t.mutation(rooms.leave, { code, token: a.token });
    expect(await t.query(rooms.players, { code })).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

// Run with REALTIME_TEST_URL=http://127.0.0.1:3210 while the local backend is running.
// This exercises the real WebSocket transport and creates one room in local development.
const url = process.env.REALTIME_TEST_URL ?? "";
it.runIf(/^http:\/\/127\.0\.0\.1:\d+$/.test(url))(
  "synchronizes two independent clients through Convex during a deferred photo request",
  async () => {
    const sources = { "0": photo, "2": createCanvas(64, 32).toDataURL("image/jpeg") };
    const code = await createRoom(url, { ...sample, sources });
    const errors: string[] = [];
    const report = (error: string) => errors.push(error);
    let a: Room | undefined;
    let b: Room | undefined;
    let second: Session | undefined;
    const first = await connectRoom(url, code, "A", (room) => (a = room), report);
    try {
      second = await connectRoom(url, code.toLowerCase(), "B", (room) => (b = room), report);
      await vi.waitFor(() => expect(a?.players.length).toBe(2));
      expect(a?.puzzle.sources).toEqual({ "0": photo });
      expect(first.photoKeys).toEqual(["0", "2"]);
      // Delay the real HTTP response while both WebSocket clients type.
      let release!: () => void;
      const waiting = new Promise<void>((done) => (release = done));
      const send = globalThis.fetch;
      const http = vi.spyOn(globalThis, "fetch").mockImplementationOnce(async (...args) => {
        const response = await send(...args);
        await waiting;
        return response;
      });
      const download = first.loadPhotos(["2"]);
      try {
        expect(http).toHaveBeenCalledOnce();
        first.cursor(7);
        await vi.waitFor(() => expect(b?.players.find((p) => p.id === first.id)?.cell).toBe(7));
        await Promise.all([first.write(1, "א"), second.write(3, "ב")]);
        await vi.waitFor(() => {
          expect(a?.letters).toEqual({ 1: "א", 3: "ב" });
          expect(b?.letters).toEqual(a?.letters);
        });
      } finally {
        release();
        http.mockRestore();
        expect(await download).toEqual(sources);
      }
      expect(await second.loadPhotos(["2"])).toEqual(sources);
      await first.write(3, "");
      await vi.waitFor(() => expect(b?.letters).toEqual({ 1: "א" }));
      await Promise.all([first.write(1, "A"), second.write(1, "B")]);
      await vi.waitFor(() => {
        expect(["A", "B"]).toContain(a?.letters[1]);
        expect(b?.letters).toEqual(a?.letters);
      });
      second.close();
      await vi.waitFor(() => expect(a?.players.length).toBe(1));
      b = undefined;
      second = await connectRoom(url, code, "C", (room) => (b = room), report);
      await vi.waitFor(() => expect(b?.letters).toEqual(a?.letters));
      expect(errors).toEqual([]);
    } finally {
      first.close();
      second?.close();
    }
  },
  20_000,
);
