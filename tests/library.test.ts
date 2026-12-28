/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { api, internal } from "../convex/_generated/api";
import type { QueryCtx } from "../convex/_generated/server";
import schema from "../convex/schema";
import { mini } from "./fixtures/minis";
import { expectPhotos, newspaperWithPhotos, photo } from "./fixtures/photos";

// The in-memory backend uses test identities without a Better Auth component.
vi.mock("../convex/auth", () => ({
  authComponent: {
    getAuthUser: async (ctx: QueryCtx) => ({ _id: (await ctx.auth.getUserIdentity())!.subject }),
  },
}));

const modules = import.meta.glob("../convex/**/*.ts");
const { rooms, library } = api;
const puzzle = { ...mini, sources: { page: photo } };
const day = 24 * 60 * 60 * 1000;
const start = Date.UTC(2026, 11, 1);
const participant = { name: "Player", token: "1".repeat(32), cell: 1 };

function setup() {
  const db = convexTest({ schema, modules, transactionLimits: true });
  return {
    db,
    owner: db.withIdentity({ subject: "owner" }),
    friend: db.withIdentity({ subject: "friend" }),
    other: db.withIdentity({ subject: "other" }),
  };
}

async function expectCleared(db: ReturnType<typeof setup>["db"]) {
  await db.run(async ({ db }) => {
    for (const table of [
      "rooms",
      "puzzles",
      "boards",
      "sources",
      "answers",
      "letters",
      "players",
      "members",
      "joinedRooms",
    ] as const) {
      expect(await db.query(table).first(), table).toBeNull();
    }
    expect(await db.system.query("_storage").first()).toBeNull();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("cleans up fully occupied 40×40 rooms without exceeding transaction limits", async () => {
  const { db } = setup();
  const board = { ...mini, rows: 40, cols: 40, clues: [], blocks: [] };
  for (let i = 0; i < 2; i++) {
    const code = await db.mutation(rooms.create, { puzzle: board });
    await db.run(async ({ db }) => {
      await Promise.all(
        Array.from({ length: 1600 }, (_, cell) => db.insert("letters", { code, cell, value: "A" })),
      );
      await Promise.all(
        Array.from({ length: 32 }, (_, n) =>
          db.insert("players", {
            code,
            name: "Player",
            token: String(n),
            color: 0,
            cell: n,
            expires: start + day,
          }),
        ),
      );
    });
  }
  vi.setSystemTime(start + 3 * day);
  await db.mutation(internal.cleanup.sweep, {});
  await expectCleared(db);
});

it("sweeps two expired puzzle families and their sixteen photo files in one batch", async () => {
  const { db, owner, friend } = setup();
  const puzzle = newspaperWithPhotos();
  for (let i = 0; i < 2; i++) {
    const code = await owner.mutation(rooms.create, { puzzle });
    const token = await owner.mutation(library.share, { code });
    const copy = await friend.mutation(library.accept, { token });
    const opened = await expectPhotos(db, copy, puzzle, { "0": photo });
    await friend.mutation(rooms.pulse, { code: copy, ...participant, signedIn: true });
    await db.mutation(rooms.pulse, { code, ...participant, guestKey: "a".repeat(32) });
    expect(opened.groups).toHaveLength(8);
  }
  expect(await db.run(({ db }) => db.query("members").take(5))).toHaveLength(4);
  expect(await db.run(({ db }) => db.system.query("_storage").take(17))).toHaveLength(16);
  vi.setSystemTime(start + 15 * day);
  await db.mutation(internal.cleanup.sweep, {});
  await expectCleared(db);
});

it("makes sharing an explicit signed-in action and creates exactly one independent blank copy", async () => {
  const { db, owner, friend } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  await db.mutation(rooms.write, { code, cell: 1, value: "A" });
  await friend.mutation(rooms.pulse, { code, ...participant });
  expect(await db.query(library.list)).toEqual([]);
  expect(await friend.query(library.list)).toEqual([]);
  expect(await owner.query(library.list)).toEqual([
    {
      code,
      title: mini.title,
      progress: 4,
      canShare: true,
      lastPlayed: start,
      expiresAt: start + 14 * day,
    },
  ]);
  await expect(db.mutation(library.share, { code })).rejects.toThrow("Sign in");
  await expect(friend.mutation(library.share, { code })).rejects.toThrow("not in your library");
  await expect(friend.mutation(library.remove, { code })).rejects.toThrow("not in your library");

  const token = await owner.mutation(library.share, { code });
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  expect(await owner.mutation(library.share, { code })).toBe(token);
  expect(await db.query(library.preview, { token: code })).toBeNull();
  expect(await db.query(library.preview, { token })).toEqual({
    title: mini.title,
    rows: mini.rows,
    cols: mini.cols,
    kind: mini.kind,
    expiresAt: start + 14 * day,
  });
  expect(await friend.query(library.list)).toEqual([]);
  await expect(db.mutation(library.accept, { token })).rejects.toThrow("Sign in");
  expect(await owner.mutation(library.accept, { token })).toBe(code);
  const [copy, again] = await Promise.all([
    friend.mutation(library.accept, { token }),
    friend.mutation(library.accept, { token }),
  ]);
  expect(copy).toBe(again);
  expect(copy).not.toBe(code);
  expect(await owner.query(library.canShare, { code })).toBe(true);
  expect(await friend.query(library.canShare, { code })).toBe(false);
  expect(await friend.query(library.canShare, { code: copy })).toBe(false);
  expect(await friend.query(library.list)).toEqual([
    expect.objectContaining({ code: copy, canShare: false, progress: 0 }),
  ]);
  await expectPhotos(db, copy, puzzle);
  expect(await db.query(rooms.letters, { code: copy })).toEqual([]);
  expect(await db.query(rooms.players, { code: copy })).toEqual([]);
  await expect(friend.mutation(library.share, { code: copy })).rejects.toThrow("original uploader");
  await db.mutation(rooms.write, { code: copy, cell: 1, value: "B" });
  expect(await friend.mutation(library.accept, { token })).toBe(copy);
  expect(await db.query(rooms.letters, { code: copy })).toEqual([{ cell: 1, value: "B" }]);
  expect(await db.query(rooms.letters, { code })).toEqual([{ cell: 1, value: "A" }]);
  await db.run(async ({ db }) => {
    expect(await db.query("boards").take(2)).toHaveLength(1);
    expect(await db.query("sources").take(2)).toHaveLength(1);
    expect(await db.system.query("_storage").take(2)).toHaveLength(1);
  });
});

it("propagates uploader corrections across copies without touching print, answers or activity", async () => {
  const { db, owner, friend, other } = setup();
  const original = newspaperWithPhotos();
  const code = await owner.mutation(rooms.create, { puzzle: original });
  const token = await owner.mutation(library.share, { code });
  const copy = await friend.mutation(library.accept, { token });
  expect(await owner.mutation(library.remember, { code })).toBe(true);
  expect(await friend.mutation(library.remember, { code: copy })).toBe(false);
  expect(await friend.mutation(library.remember, { code })).toBe(false);
  await db.mutation(rooms.pulse, { code, ...participant, guestKey: "a".repeat(32) });
  await db.mutation(rooms.write, { code, cell: 1, value: "א" });
  await db.mutation(rooms.write, { code: copy, cell: 1, value: "ב" });
  await db.mutation(rooms.setTentative, {
    code,
    token: participant.token,
    clue: 1,
    tentative: true,
  });
  const initial = await db.query(rooms.open, { code });
  if (!initial?.puzzleId) throw new Error("Missing puzzle");
  const { roomId, puzzleId } = initial;
  expect(initial.revision).toBe(0);
  expect(await db.query(rooms.revision, { puzzleId })).toBe(0);
  const [uploaded] = await owner.query(library.list);
  const {
    items: [shared],
    joined: [joined],
  } = await friend.query(library.home);
  const expected = structuredClone(original);
  expected.title = "תשחץ שבת";
  expected.clues[1].text = "ההתחלה של __";
  const edit = {
    code,
    roomId,
    title: { before: original.title, after: expected.title },
    clues: [{ index: 1, before: original.clues[1].text, after: expected.clues[1].text }],
  };
  vi.setSystemTime(start + day);
  expect(await owner.mutation(library.edit, edit)).toBe(1);
  expect(await owner.mutation(library.edit, edit)).toBe(1);
  expect(await db.query(rooms.revision, { puzzleId })).toBe(1);
  const fresh = await other.mutation(library.accept, { token });
  for (const room of [code, copy, fresh]) {
    const opened = await expectPhotos(db, room, expected, { "0": photo });
    expect(opened).toMatchObject({ puzzleId, revision: 1 });
  }
  expect(await db.query(rooms.play, { code })).toEqual({ cells: " א", tentative: [1] });
  expect(await db.query(rooms.play, { code: copy })).toEqual({ cells: " ב" });
  expect(await db.query(rooms.play, { code: fresh })).toEqual({ cells: "" });
  expect(await owner.query(library.list)).toEqual([{ ...uploaded, title: expected.title }]);
  expect(await friend.query(library.home)).toEqual({
    items: [{ ...shared, title: expected.title }],
    joined: [{ ...joined, title: expected.title }],
  });
  expect(await db.query(library.preview, { token })).toMatchObject({ title: expected.title });
});

it("requires the original upload, signed holder and exact room even after removal", async () => {
  const { db, owner, friend } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const token = await owner.mutation(library.share, { code });
  const copy = await friend.mutation(library.accept, { token });
  const { roomId } = await expectPhotos(db, code, puzzle);
  const recipient = await expectPhotos(db, copy, puzzle);
  const edit = { code, roomId, title: { before: puzzle.title, after: "Weekend" }, clues: [] };
  await expect(db.mutation(library.edit, edit)).rejects.toThrow("Sign in");
  await expect(friend.mutation(library.edit, edit)).rejects.toThrow("not in your library");
  await expect(
    friend.mutation(library.edit, { ...edit, code: copy, roomId: recipient.roomId }),
  ).rejects.toThrow("original uploader");
  await expect(owner.mutation(library.edit, { ...edit, roomId: recipient.roomId })).rejects.toThrow(
    "no longer available",
  );
  await owner.mutation(library.remove, { code });
  await expect(owner.mutation(library.edit, edit)).rejects.toThrow("not in your library");
  expect((await expectPhotos(db, copy, puzzle)).revision).toBe(0);
  await friend.mutation(library.remove, { code: copy });
  expect(await db.query(rooms.revision, { puzzleId: recipient.puzzleId! })).toBeNull();
});

it("merges independent corrections, rejecting the entire save on an overlapping stale edit", async () => {
  const { db, owner } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const { roomId } = await expectPhotos(db, code, puzzle);
  const first = { index: 0, before: mini.clues[0].text, after: "Polish" };
  const next = { index: 1, before: mini.clues[1].text, after: "Quick" };
  const [a, b] = await Promise.all(
    [first, next].map((field) => owner.mutation(library.edit, { code, roomId, clues: [field] })),
  );
  expect([a, b].sort((x, y) => x - y)).toEqual([1, 2]);
  const title = { before: puzzle.title, after: "Saturday" };
  await expect(
    owner.mutation(library.edit, {
      code,
      roomId,
      title,
      clues: [
        { index: 2, before: mini.clues[2].text, after: "Top" },
        { ...first, after: "Other" },
      ],
    }),
  ).rejects.toThrow("changed on another device");
  const changed = structuredClone(puzzle);
  changed.clues[0].text = first.after;
  changed.clues[1].text = next.after;
  expect((await expectPhotos(db, code, changed)).revision).toBe(2);
  expect(await owner.mutation(library.edit, { code, roomId, title, clues: [] })).toBe(3);
  await expect(
    owner.mutation(library.edit, { code, roomId, title: { ...title, after: "Late" }, clues: [] }),
  ).rejects.toThrow("changed on another device");
});

it("rejects invalid titles, clues and duplicate indices before applying any edits", async () => {
  const { db, owner } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const { roomId } = await expectPhotos(db, code, puzzle);
  const clue = { index: 1, before: mini.clues[1].text, after: "Quick" };
  const title = { before: mini.title, after: "Weekend" };
  for (const index of [-1, 0.5, mini.clues.length, NaN, Infinity])
    await expect(
      owner.mutation(library.edit, { code, roomId, title, clues: [{ ...clue, index }] }),
    ).rejects.toThrow("Choose each clue");
  await expect(
    owner.mutation(library.edit, { code, roomId, title, clues: [clue, clue] }),
  ).rejects.toThrow("Choose each clue");
  for (const after of ["  ", "x".repeat(501)])
    await expect(
      owner.mutation(library.edit, { code, roomId, title, clues: [{ ...clue, after }] }),
    ).rejects.toThrow("500");
  for (const after of ["  ", "x".repeat(121)])
    await expect(
      owner.mutation(library.edit, { code, roomId, title: { ...title, after }, clues: [clue] }),
    ).rejects.toThrow("120");
  expect((await expectPhotos(db, code, puzzle)).revision).toBe(0);
});

it("revokes removed rooms and the uploader's link while other holders retain their copies", async () => {
  const { db, owner, friend, other } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const token = await owner.mutation(library.share, { code });
  const a = await friend.mutation(library.accept, { token });
  const b = await other.mutation(library.accept, { token });
  const { roomId } = await expectPhotos(db, a, puzzle);
  await expect(db.mutation(rooms.photos, { code: b, roomId, groups: [0] })).rejects.toThrow(
    "no longer available",
  );
  await db.mutation(rooms.pulse, { code: a, ...participant });
  await db.mutation(rooms.write, { code: a, cell: 1, value: "X" });
  await db.mutation(rooms.write, { code: b, cell: 1, value: "Y" });
  await friend.mutation(library.remove, { code: a });
  expect(await db.query(rooms.exists, { code: a })).toBe(false);
  expect(await db.query(rooms.activeCodes, { codes: [code, a, b] })).toEqual([code, b]);
  expect(await db.query(rooms.load, { code: a })).toBeNull();
  await expect(db.mutation(rooms.photos, { code: a, roomId, groups: [0] })).rejects.toThrow(
    "no longer available",
  );
  expect(await db.query(rooms.players, { code: a })).toEqual([]);
  expect(await db.query(rooms.letters, { code: a })).toEqual([]);
  await expect(db.mutation(rooms.pulse, { code: a, ...participant })).rejects.toThrow();
  await expect(db.mutation(rooms.write, { code: a, cell: 1, value: "Z" })).rejects.toThrow();
  expect(await db.query(library.preview, { token })).not.toBeNull();

  await owner.mutation(library.remove, { code });
  expect(await db.query(library.preview, { token })).toBeNull();
  await expect(friend.mutation(library.accept, { token })).rejects.toThrow("no longer available");
  expect(await owner.query(library.list)).toEqual([]);
  await expectPhotos(db, b, puzzle);
  expect(await db.query(rooms.letters, { code: b })).toEqual([{ cell: 1, value: "Y" }]);
  await other.mutation(library.remove, { code: b });
  await expectCleared(db);
});

it("extends guest retention only from actual edits and honors the new deadline", async () => {
  const { db, owner } = setup();
  const code = await db.mutation(rooms.create, { puzzle });
  await expect(owner.mutation(library.share, { code })).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(day);
  await db.mutation(rooms.write, { code, cell: 1, value: "א" });
  await vi.advanceTimersByTimeAsync(day);
  await db.finishInProgressScheduledFunctions();
  expect(await db.query(rooms.exists, { code })).toBe(true);
  await vi.advanceTimersByTimeAsync(day - 1_000);
  await owner.mutation(library.remember, { code });
  expect((await owner.query(library.home)).joined).toMatchObject([
    { code, expiresAt: start + 3 * day },
  ]);
  await db.mutation(rooms.pulse, { code, ...participant });
  await db.mutation(rooms.write, { code, cell: 1, value: "א" });
  await db.mutation(rooms.write, { code, cell: 2, value: "" });
  await vi.advanceTimersByTimeAsync(1_000);
  await db.finishInProgressScheduledFunctions();
  expect(await db.query(rooms.exists, { code })).toBe(false);
  expect((await owner.query(library.home)).joined).toEqual([]);
  await expectCleared(db);
});

it("does not renew a puzzle when a friend accepts or imports it just before expiry", async () => {
  const { db, owner, friend, other } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const token = await owner.mutation(library.share, { code });
  await vi.advanceTimersByTimeAsync(14 * day - 1_000);
  const copy = await friend.mutation(library.accept, { token });
  await other.mutation(library.importRecents, { codes: [copy] });
  const expiresAt = start + 14 * day;
  expect((await friend.query(library.home)).items).toMatchObject([
    { code: copy, lastPlayed: expiresAt - 1_000, expiresAt },
  ]);
  expect((await other.query(library.home)).joined).toMatchObject([{ code: copy, expiresAt }]);
  await vi.advanceTimersByTimeAsync(1_000);
  await db.finishInProgressScheduledFunctions();
  await expectCleared(db);
});

it("keeps the latest edit deadline after the writer removes a copy or deletes their account", async () => {
  const { db, owner, friend, other } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const token = await owner.mutation(library.share, { code });
  const copy = await friend.mutation(library.accept, { token });
  const remaining = await other.mutation(library.accept, { token });
  await vi.advanceTimersByTimeAsync(day);
  await db.mutation(rooms.write, { code: copy, cell: 1, value: "A" });
  await friend.mutation(library.remove, { code: copy });
  expect(await db.query(library.preview, { token })).toMatchObject({ expiresAt: start + 15 * day });

  await vi.advanceTimersByTimeAsync(day);
  await db.mutation(rooms.write, { code, cell: 1, value: "B" });
  await db.mutation(internal.cleanup.removeAccount, { userId: "owner" });
  expect(await db.query(library.preview, { token })).toBeNull();
  expect((await other.query(library.home)).items).toMatchObject([
    { code: remaining, progress: 0, expiresAt: start + 16 * day },
  ]);
  await vi.advanceTimersByTimeAsync(14 * day - 1);
  await db.finishInProgressScheduledFunctions();
  await expectPhotos(db, remaining, puzzle);
  await vi.advanceTimersByTimeAsync(1);
  await db.finishInProgressScheduledFunctions();
  await expectCleared(db);
});

it("rechecks shared renewals when the sweep beats the original timer", async () => {
  const { db, owner, friend } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const token = await owner.mutation(library.share, { code });
  const copy = await friend.mutation(library.accept, { token });
  const original = await db.run(({ db }) => db.query("puzzles").unique());
  for (const value of ["A", "B", ""]) {
    await vi.advanceTimersByTimeAsync(1_000);
    await db.mutation(rooms.write, { code: copy, cell: 1, value });
    expect(await db.query(library.preview, { token })).toMatchObject({
      expiresAt: Date.now() + 14 * day,
    });
  }
  // Public deadlines are exact without rewriting the shared document per letter.
  expect.soft(await db.run(({ db }) => db.query("puzzles").unique())).toEqual(original);
  const deadline = Date.now() + 14 * day;
  const firstDeadline = start + 14 * day;
  await vi.advanceTimersByTimeAsync(firstDeadline - Date.now() - 1);
  // Move the wall clock to the original deadline with its timer still queued.
  vi.setSystemTime(firstDeadline);
  await expectPhotos(db, code, puzzle);
  await db.mutation(internal.cleanup.sweep, {});
  await vi.advanceTimersByTimeAsync(1);
  await db.finishInProgressScheduledFunctions();
  const timers = await db.run(({ db }) => db.system.query("_scheduled_functions").take(5));
  expect(timers.filter((timer) => timer.state.kind === "pending")).toMatchObject([
    { scheduledTime: deadline },
  ]);
  expect((await owner.query(library.home)).items).toMatchObject([{ code, expiresAt: deadline }]);
  await vi.advanceTimersByTimeAsync(deadline - Date.now() - 1);
  expect(await db.query(rooms.play, { code: copy })).toMatchObject({ cells: "" });
  await vi.advanceTimersByTimeAsync(1);
  await db.finishInProgressScheduledFunctions();
  await expectCleared(db);
});

it("renews all copies on a move, keeps progress separate and expires a large family in batches", async () => {
  const { db, owner, friend } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const token = await owner.mutation(library.share, { code });
  const copy = await friend.mutation(library.accept, { token });
  const { roomId } = await expectPhotos(db, copy, puzzle);
  const siblings = [];
  for (let n = 0; n < 5; n++) {
    const member = db.withIdentity({ subject: "guest" + n });
    siblings.push(await member.mutation(library.accept, { token }));
  }
  await vi.advanceTimersByTimeAsync(13 * day);
  for (const value of ["Y", "X", ""]) {
    await vi.advanceTimersByTimeAsync(1_000);
    await db.mutation(rooms.write, { code: copy, cell: 1, value });
    const [item] = await friend.query(library.list);
    expect(item.progress).toBe(value ? 4 : 0);
  }
  const deadline = Date.now() + 14 * day;
  await vi.advanceTimersByTimeAsync(day);
  await db.finishInProgressScheduledFunctions();
  expect(await owner.query(library.list)).toEqual([
    expect.objectContaining({
      lastPlayed: start,
      expiresAt: deadline,
      progress: 0,
    }),
  ]);
  // Emulate an overdue job. No client should be able to revive expired data.
  vi.setSystemTime(deadline);
  expect(await db.query(rooms.open, { code: copy })).toBeNull();
  await expect(db.mutation(rooms.photos, { code: copy, roomId, groups: [0] })).rejects.toThrow(
    "no longer available",
  );
  await expect(friend.mutation(rooms.write, { code: copy, cell: 1, value: "A" })).rejects.toThrow();
  await expect(owner.mutation(library.share, { code })).rejects.toThrow();
  await expect(friend.mutation(library.accept, { token })).rejects.toThrow();
  await db.mutation(internal.cleanup.sweep, {});
  expect(await db.query(library.preview, { token })).toBeNull();
  for (const code of siblings) {
    expect(await db.query(rooms.exists, { code })).toBe(false);
    expect(await db.query(rooms.load, { code })).toBeNull();
  }
  await db.finishAllScheduledFunctions(vi.runAllTimers);
  await expectCleared(db);
});

it("migrates old rooms without losing progress or photos and grants a single guest grace period", async () => {
  const { db } = setup();
  const codes = ["ABCDEF", "ABCDEG", "ABCDEH", "ABCDEJ"];
  await db.run(async ({ db }) => {
    for (const code of codes) {
      await db.insert("rooms", { code, puzzle: mini });
      await db.insert("sources", { code, images: puzzle.sources });
      await db.insert("letters", { code, cell: 1, value: "A" });
    }
  });
  vi.setSystemTime(start + 7 * day);
  const code = codes[0];
  expect(await db.query(rooms.load, { code })).toEqual(puzzle);
  await db.mutation(rooms.write, { code, cell: 1, value: "B" });
  await db.mutation(internal.cleanup.sweep, {});
  await vi.advanceTimersByTimeAsync(1);
  await db.finishInProgressScheduledFunctions();
  for (const key of codes) {
    expect(await db.query(rooms.load, { code: key })).toEqual(puzzle);
    expect(await db.query(rooms.letters, { code: key })).toEqual([
      { cell: 1, value: key === code ? "B" : "A" },
    ]);
  }
  await db.run(async ({ db }) => {
    expect(await db.query("puzzles").take(10)).toHaveLength(4);
  });
  await vi.advanceTimersByTimeAsync(day);
  await db.mutation(internal.cleanup.sweep, {});
  await vi.advanceTimersByTimeAsync(day + 1);
  await db.finishInProgressScheduledFunctions();
  await expectCleared(db);
});

it("syncs joined rooms across sessions while keeping access separate from ownership", async () => {
  const { db, owner, friend, other } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const token = await owner.mutation(library.share, { code });
  const copy = await friend.mutation(library.accept, { token });
  const secondDevice = db.withIdentity({ subject: "friend" });
  expect(await db.query(library.home)).toEqual({ items: [], joined: [] });
  await expect(db.mutation(library.remember, { code })).rejects.toThrow("Sign in");
  await expect(db.mutation(library.forget, { code })).rejects.toThrow("Sign in");
  await owner.mutation(library.remember, { code });
  await friend.mutation(library.remember, { code: copy });
  await friend.mutation(library.remember, { code: "MISSING" });
  const visit = start + 1_000;
  vi.setSystemTime(visit);
  await Promise.all(
    [friend, secondDevice].map((user) => user.mutation(library.remember, { code })),
  );
  expect((await owner.query(library.home)).joined).toEqual([]);
  expect(await other.query(library.home)).toEqual({ items: [], joined: [] });
  const edit = start + 2_000;
  vi.setSystemTime(edit);
  await db.mutation(rooms.write, { code, cell: 1, value: "A" });
  expect(await secondDevice.query(library.home)).toEqual({
    items: await friend.query(library.list),
    joined: [
      { code, title: puzzle.title, progress: 4, lastPlayed: visit, expiresAt: edit + 14 * day },
    ],
  });
  await expect(friend.mutation(library.share, { code })).rejects.toThrow("not in your library");
  await expect(friend.mutation(library.remove, { code })).rejects.toThrow("not in your library");

  await other.mutation(library.remember, { code });
  await secondDevice.mutation(library.forget, { code });
  await secondDevice.mutation(library.forget, { code });
  expect((await friend.query(library.home)).joined).toEqual([]);
  expect((await other.query(library.home)).joined).toMatchObject([{ code }]);
  expect(await db.query(rooms.letters, { code })).toEqual([{ cell: 1, value: "A" }]);
  await owner.mutation(library.remove, { code });
  expect((await other.query(library.home)).joined).toEqual([]);
  expect((await friend.query(library.home)).items).toMatchObject([{ code: copy }]);
});

it("orders history by the viewer's last visit and never revives an expired room", async () => {
  const { db, owner, friend } = setup();
  const a = await owner.mutation(rooms.create, { puzzle });
  const b = await db.mutation(rooms.create, { puzzle });
  const codes = async () => (await friend.query(library.home)).joined.map((item) => item.code);
  await friend.mutation(library.remember, { code: a });
  vi.setSystemTime(start + 100);
  await friend.mutation(library.remember, { code: b });
  vi.setSystemTime(start + 200);
  await owner.mutation(rooms.write, { code: a, cell: 1, value: "A" });
  expect(await codes()).toEqual([b, a]);
  await friend.mutation(library.remember, { code: a });
  expect(await codes()).toEqual([a, b]);
  await friend.mutation(library.forget, { code: b });
  vi.setSystemTime(start + 2 * day + 1_000);
  await friend.mutation(library.remember, { code: b });
  expect(await codes()).toEqual([a]);
});

it("removes an account in batches, revoking scans but preserving independent copies and hosts", async () => {
  const { db, owner, friend, other } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  const token = await owner.mutation(library.share, { code });
  const copy = await friend.mutation(library.accept, { token });
  const host = await other.mutation(rooms.create, { puzzle });
  const link = await other.mutation(library.share, { code: host });
  const received = await owner.mutation(library.accept, { token: link });
  const extra = await owner.mutation(rooms.create, { puzzle });
  await owner.mutation(library.remember, { code: host });
  await other.mutation(library.remember, { code });
  await other.mutation(library.remember, { code: copy });
  await db.mutation(rooms.write, { code: copy, cell: 1, value: "Z" });
  await db.mutation(rooms.write, { code: extra, cell: 2, value: "B" });
  await db.mutation(rooms.pulse, { code: extra, ...participant });

  await db.mutation(internal.cleanup.removeAccount, { userId: "owner" });
  await vi.advanceTimersByTimeAsync(5);
  await db.finishInProgressScheduledFunctions();
  expect(await owner.query(library.home)).toEqual({ items: [], joined: [] });
  expect(await db.query(rooms.activeCodes, { codes: [code, copy, host, received, extra] })).toEqual(
    [copy, host],
  );
  expect(await db.query(library.preview, { token })).toBeNull();
  expect(await db.query(library.preview, { token: link })).not.toBeNull();
  await expectPhotos(db, copy, puzzle);
  expect(await db.query(rooms.letters, { code: copy })).toEqual([{ cell: 1, value: "Z" }]);
  expect((await other.query(library.home)).joined).toMatchObject([{ code: copy }]);
  await db.mutation(internal.cleanup.removeAccount, { userId: "owner" });
  await db.mutation(internal.cleanup.removeAccount, { userId: "friend" });
  await db.mutation(internal.cleanup.removeAccount, { userId: "other" });
  await expectCleared(db);
});

it("removes the deleted account’s devices while preserving other players, answers and tentative clues", async () => {
  const { db, owner, friend, other } = setup();
  const owned = await owner.mutation(rooms.create, { puzzle });
  const visitor = { ...participant, signedIn: true, name: "Dana" };
  const mobile = { ...visitor, token: "2".repeat(32), cell: 2 };
  const host = { ...visitor, token: "3".repeat(32), name: "רן", cell: 3 };
  const teammate = { ...visitor, token: "4".repeat(32), name: "Jo", cell: 2 };
  const write = (code: string, token: string, cell: number, value: string) =>
    db.mutation(rooms.write, { code, token, cell, value });

  await owner.mutation(rooms.pulse, { code: owned, ...visitor });
  await write(owned, visitor.token, 1, "T");
  expect(await db.query(rooms.play, { code: owned })).toEqual({ cells: " T" });

  // Three visited rooms force the account cleanup to continue in a second batch.
  const visits = [];
  for (let i = 0; i < 3; i++) {
    const code = await friend.mutation(rooms.create, { puzzle });
    await owner.mutation(library.remember, { code });
    const id = await owner.mutation(rooms.pulse, { code, ...visitor });
    expect(await owner.mutation(rooms.pulse, { code, ...mobile })).toBe(id);
    await write(code, visitor.token, 1, "T");
    await db.mutation(rooms.setTentative, { code, token: mobile.token, clue: 1, tentative: true });
    visits.push(code);
  }
  const [shared, ...solo] = visits;
  const hostId = await friend.mutation(rooms.pulse, { code: shared, ...host });
  const teammateId = await other.mutation(rooms.pulse, { code: shared, ...teammate });
  await write(shared, host.token, 3, "A");
  await write(shared, teammate.token, 2, "E");
  const before = await db.query(rooms.play, { code: shared });
  expect(before).toEqual({ cells: " T E A", tentative: [1] });
  expect(await db.query(rooms.players, { code: shared })).toHaveLength(3);

  await db.mutation(internal.cleanup.removeAccount, { userId: "owner" });
  await vi.advanceTimersByTimeAsync(5);
  await db.finishInProgressScheduledFunctions();
  expect(await owner.query(library.home)).toEqual({ items: [], joined: [] });
  expect(await db.query(rooms.exists, { code: owned })).toBe(false);
  expect(await db.query(rooms.play, { code: owned })).toBeNull();
  await db.run(async ({ db }) => {
    const remaining = await db.query("members").take(10);
    expect(new Set(remaining.map((m) => m._id))).toEqual(new Set([hostId, teammateId]));
    expect((await db.query("players").take(10)).map((p) => p.token).sort()).toEqual([
      host.token,
      teammate.token,
    ]);
    expect(await db.query("answers").take(10)).toHaveLength(visits.length);
  });
  expect(await db.query(rooms.play, { code: shared })).toEqual(before);
  const remaining = await db.query(rooms.players, { code: shared });
  expect(remaining).toHaveLength(2);
  expect(remaining).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: hostId, name: host.name, cell: host.cell }),
      expect.objectContaining({ id: teammateId, name: teammate.name, cell: teammate.cell }),
    ]),
  );
  for (const code of solo) {
    expect(await db.query(rooms.players, { code })).toEqual([]);
    expect(await db.query(rooms.play, { code })).toEqual({ cells: " T", tentative: [1] });
  }
  await expect(write(shared, mobile.token, 2, "X")).rejects.toThrow("Rejoin room");
  for (const code of visits) await friend.mutation(library.remove, { code });
  await expectCleared(db);
});

it("isolates reused room codes even while older bookmarks and members are being drained", async () => {
  const { db, owner, friend } = setup();
  const code = await owner.mutation(rooms.create, { puzzle });
  await db.run(async ({ db }) => {
    const room = await db.query("rooms").first();
    await Promise.all(
      Array.from({ length: 101 }, (_, n) =>
        db.insert("joinedRooms", { viewer: "a" + n, roomId: room!._id, lastPlayed: start }),
      ),
    );
    await Promise.all(
      Array.from({ length: 101 }, (_, n) =>
        db.insert("members", { owner: "a:past" + n, roomId: room!._id }),
      ),
    );
  });
  await friend.mutation(library.remember, { code });
  await owner.mutation(library.remove, { code });
  const next = await owner.mutation(rooms.create, { puzzle });
  await db.run(async ({ db }) => {
    const room = await db
      .query("rooms")
      .withIndex("by_code", (q) => q.eq("code", next))
      .unique();
    await db.patch("rooms", room!._id, { code });
    expect(await db.query("joinedRooms").first()).not.toBeNull();
    expect(await db.query("members").first()).not.toBeNull();
  });
  expect((await friend.query(library.home)).joined).toEqual([]);
  await friend.mutation(library.remember, { code });
  const newMember = await friend.mutation(rooms.pulse, { code, ...participant, signedIn: true });
  await vi.advanceTimersByTimeAsync(5);
  await db.finishInProgressScheduledFunctions();
  expect((await friend.query(library.home)).joined).toMatchObject([{ code }]);
  await db.run(async ({ db }) => {
    expect(await db.query("joinedRooms").take(3)).toHaveLength(1);
    expect((await db.query("members").unique())?._id).toBe(newMember);
  });
});

it("imports up to six local shortcuts in order without promoting, duplicating or renewing rooms", async () => {
  const { db, owner, friend } = setup();
  const expired = await db.mutation(rooms.create, { puzzle });
  const owned = await friend.mutation(rooms.create, { puzzle });
  const a = await owner.mutation(rooms.create, { puzzle });
  const b = await owner.mutation(rooms.create, { puzzle });
  const c = await owner.mutation(rooms.create, { puzzle });
  const d = await owner.mutation(rooms.create, { puzzle });
  vi.setSystemTime(start + 1000);
  await friend.mutation(library.remember, { code: d });
  await friend.mutation(library.remember, { code: expired });
  vi.setSystemTime(start + 2000);
  await friend.mutation(library.remember, { code: c });
  vi.setSystemTime(start + 3 * day); // Deliberately leave scheduled cleanup pending.
  const existing = await friend.query(library.home);
  expect(existing.joined.map(({ code }) => code)).toEqual([c, d]);
  await expect(db.mutation(library.importRecents, { codes: [b] })).rejects.toThrow("Sign in");
  await expect(friend.mutation(library.importRecents, { codes: Array(7).fill(b) })).rejects.toThrow(
    "Too many",
  );
  await friend.mutation(library.forget, { code: expired });
  const codes = [d, b, owned, expired, "MISSNG", a];
  await friend.mutation(library.importRecents, { codes });
  const result = await friend.query(library.home);
  expect(result.items).toEqual(existing.items);
  expect(result.joined.slice(0, 2)).toEqual(existing.joined);
  expect(result.joined.map(({ code }) => code)).toEqual([c, d, b, a]);
  const scans = { used: 0, limit: 20, resetAt: Date.UTC(2027, 0, 1) };
  expect(await db.query(internal.library.homeForAccount, { viewer: "friend" })).toEqual({
    ...result,
    scans,
  });
  await friend.mutation(library.importRecents, { codes: [a, a, b, d, c, c] });
  expect(await friend.query(library.home)).toEqual(result);
  await db.run(async ({ db }) => {
    expect(await db.query("joinedRooms").take(6)).toHaveLength(4);
  });
  vi.setSystemTime(start + 15 * day);
  expect(await db.query(internal.library.homeForAccount, { viewer: "friend" })).toEqual({
    items: [],
    joined: [],
    scans,
  });
  expect(await friend.query(library.home)).toEqual({ items: [], joined: [] });
});

it("returns the latest 100 joined rooms and removes older history on account deletion too", async () => {
  const { db, owner, friend } = setup();
  const code = await friend.mutation(rooms.create, { puzzle });
  await db.run(async ({ db }) => {
    const host = await db.query("rooms").first();
    if (!host || !("puzzleId" in host)) throw new Error("Missing test puzzle");
    for (let i = 0; i < 103; i++) {
      const roomId = await db.insert("rooms", {
        puzzleId: host.puzzleId,
        code: "ROOM" + i,
        holder: "host" + i,
        canShare: false,
        filled: 0,
        lastPlayed: start,
      });
      await db.insert("joinedRooms", { viewer: "owner", roomId, lastPlayed: start - i });
    }
  });
  const { joined } = await owner.query(library.home);
  expect(joined).toHaveLength(100);
  expect(joined[0].code).toBe("ROOM0");
  expect(joined.at(-1)?.code).toBe("ROOM99");
  await db.mutation(internal.cleanup.removeAccount, { userId: "owner" });
  await vi.advanceTimersByTimeAsync(5);
  await db.finishInProgressScheduledFunctions();
  await db.run(async ({ db }) => {
    expect(await db.query("joinedRooms").first()).toBeNull();
  });
  expect(await db.query(rooms.activeCodes, { codes: [code, "ROOM102"] })).toEqual([
    code,
    "ROOM102",
  ]);
});
