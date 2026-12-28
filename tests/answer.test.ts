/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { answerInput, answerLetter, hebrewKeyRows } from "../src/lib/answer";
import type { Puzzle } from "../src/lib/puzzle";
import type { QueryCtx } from "../convex/_generated/server";

vi.mock("../convex/auth", () => ({
  authComponent: {
    getAuthUser: async (ctx: QueryCtx) => ({ _id: (await ctx.auth.getUserIdentity())!.subject }),
  },
}));

const modules = import.meta.glob("../convex/**/*.ts");
const puzzle: Puzzle = {
  title: "שלום לך",
  kind: "crossword",
  direction: "rtl",
  rows: 23,
  cols: 23,
  blocks: [],
  clues: [{ cell: null, start: 22, dir: "left", text: "עץ בקיץ" }],
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("handles all five Hebrew endings in typed and pasted answers while preserving marks", () => {
  expect(answerInput("מלך, מים, גן, כיף, עץ!").join("")).toBe("מלכמימגנכיפעצ");
  expect(answerInput("ךּ a é 3")).toEqual(["כּ", "A", "É", "3"]);
  expect(answerLetter("")).toBe("");
  expect(hebrewKeyRows.join("").split("").sort().join("")).toBe("אבגדהוזחטיכלמנסעפצקרשת");
});

it("enforces regular letters on direct writes without changing names, clues or titles", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const code = await t.mutation(api.rooms.create, { puzzle });
  await t.mutation(api.rooms.pulse, { code, name: "חן", token: "1".repeat(32), cell: null });
  const values = ["ך", "ם", "ן", "ף", "ץ", "ךּ", "A", "7"];
  for (const [cell, value] of values.entries()) {
    await t.mutation(api.rooms.write, { code, cell, value });
  }
  await expect(t.mutation(api.rooms.write, { code, cell: 1, value: "םן" })).rejects.toThrow(
    "one letter",
  );
  const saved = await t.run(({ db }) => db.query("answers").unique());
  expect(saved?.cells.split(" ")).toEqual(["כ", "מ", "נ", "פ", "צ", "כּ", "A", "7"]);
  expect(await t.run(({ db }) => db.query("letters").first())).toBeNull();
  expect(await t.query(api.rooms.load, { code })).toEqual(puzzle);
  expect((await t.query(api.rooms.players, { code }))[0].name).toBe("חן");
  await t.mutation(api.rooms.write, { code, cell: 0, value: "" });
  expect(await t.query(api.rooms.letters, { code })).toHaveLength(7);
});

it("repairs equivalent legacy writes without changing progress or extending retention", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const code = await t.mutation(api.rooms.create, { puzzle });
  await t.run(async ({ db }) => {
    await db.insert("letters", { code, cell: 1, value: "ך" });
    const row = await db.query("rooms").unique();
    await db.patch("rooms", row!._id, { filled: 1 });
  });
  const room = () =>
    t.run(async ({ db }) => [await db.query("rooms").unique(), await db.query("puzzles").unique()]);
  const before = await room();
  await vi.advanceTimersByTimeAsync(60_000);
  await t.mutation(api.rooms.write, { code, cell: 1, value: "כ" });
  await t.mutation(api.rooms.write, { code, cell: 1, value: "ך" });
  expect(await t.run(({ db }) => db.query("letters").unique())).toMatchObject({ value: "כ" });
  expect(await room()).toEqual(before);
});

it("reads legacy rows immediately and backfills multiple pages idempotently, touching only letters", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const code = await t.withIdentity({ subject: "owner" }).mutation(api.rooms.create, { puzzle });
  await t.mutation(api.rooms.pulse, { code, name: "חן", token: "2".repeat(32), cell: 1 });
  const legacy: Record<number, string> = {
    0: "ך",
    249: "ם",
    250: "ן",
    499: "ף",
    500: "ץ",
    502: "ךּ",
  };
  const expected: Record<number, string> = {
    0: "כ",
    249: "מ",
    250: "נ",
    499: "פ",
    500: "צ",
    502: "כּ",
  };
  await t.run(async ({ db }) => {
    await Promise.all(
      Array.from({ length: 503 }, (_, cell) =>
        db.insert("letters", { code, cell, value: legacy[cell] ?? "A" }),
      ),
    );
    const room = await db.query("rooms").unique();
    await db.patch("rooms", room!._id, { filled: 503 });
  });
  const snapshot = () =>
    t.run(async ({ db }) => ({
      letters: await db.query("letters").withIndex("by_code_cell").take(504),
      room: await db.query("rooms").unique(),
      puzzle: await db.query("puzzles").unique(),
      board: await db.query("boards").unique(),
      player: await db.query("players").unique(),
    }));
  const before = await snapshot();
  const after = before.letters.map((row) => ({ ...row, value: expected[row.cell] ?? "A" }));
  expect(await t.query(api.rooms.letters, { code })).toEqual(
    after.map(({ cell, value }) => ({ cell, value })),
  );
  await vi.advanceTimersByTimeAsync(1_000);
  const run = (dryRun: boolean) => t.action(internal.rooms.normalizeAnswerLetters, { dryRun });
  expect(await run(true)).toEqual({ scanned: 503, matched: 6, updated: 0 });
  expect(await snapshot()).toEqual(before);
  expect(await run(false)).toEqual({ scanned: 503, matched: 6, updated: 6 });
  expect(await run(false)).toEqual({ scanned: 503, matched: 0, updated: 0 });
  expect(await run(true)).toEqual({ scanned: 503, matched: 0, updated: 0 });
  expect(await snapshot()).toEqual({ ...before, letters: after });
});
