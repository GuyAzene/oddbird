/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { editAnswer, markClue } from "../src/lib/answer";
import { mini } from "./fixtures/minis";

const modules = import.meta.glob("../convex/**/*.ts");
const { rooms } = api;
const token = "a".repeat(32);
const guest = { token, guestKey: "b".repeat(32), name: "Alex", cell: null };
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("keeps letters and flags independent without changing previous snapshots", () => {
  const blank = { cells: "" };
  const flagged = markClue(blank, 1, true);
  const filled = editAnswer(flagged, 3, "שׁ");
  expect(filled).toEqual({ cells: "   שׁ", tentative: [1] });
  expect(editAnswer(filled, 3, "שׁ")).toBe(filled);
  expect(markClue(filled, 1, true)).toBe(filled);
  expect(editAnswer(filled, 3, "")).toEqual(flagged);
  expect(markClue(filled, 1, false)).toEqual({ cells: "   שׁ" });
  expect(filled.tentative).toEqual([1]);
  expect(flagged).toEqual({ cells: "", tentative: [1] });
  expect(blank).toEqual({ cells: "" });
});

it("preserves old letters when a flag migrates a legacy room", async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const code = "ABCDEF";
  await t.run(async ({ db }) => {
    await db.insert("rooms", { code, puzzle: mini });
    await db.insert("letters", { code, cell: 1, value: "A" });
  });
  await t.mutation(rooms.pulse, { code, ...guest });
  await t.mutation(rooms.setTentative, { code, token, clue: 1, tentative: true });
  expect(await t.query(rooms.play, { code })).toEqual({ cells: " A", tentative: [1] });
  expect(await t.run((ctx) => ctx.db.query("letters").first())).toBeNull();
  expect(await t.run((ctx) => ctx.db.query("rooms").unique())).toMatchObject({ filled: 1 });
  await t.mutation(rooms.write, { code, token, cell: 2, value: "B", clue: 0 });
  expect(await t.query(rooms.play, { code })).toEqual({ cells: " A B", tentative: [1] });
  const row = await t.run((ctx) => ctx.db.query("answers").unique());
  expect(Object.keys(row!).sort()).toEqual(["_creationTime", "_id", "cells", "tentative"]);
  await t.mutation(rooms.write, { code, cell: 2, value: "C" });
  expect(await t.query(rooms.play, { code })).toEqual({ cells: " A C", tentative: [1] });
  expect(await t.query(rooms.letters, { code })).toEqual([
    { cell: 1, value: "A" },
    { cell: 2, value: "C" },
  ]);
});

it("permits flagging an empty clue but validates the lease and clue and preserves the expiry deadline", async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const code = await t.mutation(rooms.create, { puzzle: mini });
  await t.mutation(rooms.pulse, { code, ...guest });
  const original = await t.run(async ({ db }) => {
    const p = (await db.query("puzzles").unique())!;
    await db.patch("puzzles", p._id, { clueCount: undefined });
    return p;
  });
  const args = { code, token, clue: 1, tentative: true };
  vi.setSystemTime(Date.now() + 5_000);
  for (const clue of [-1, 1.5, mini.clues.length]) {
    await expect(t.mutation(rooms.setTentative, { ...args, clue })).rejects.toThrow(
      "Choose a clue",
    );
  }
  await t.mutation(rooms.setTentative, args);
  await t.mutation(rooms.setTentative, args);
  expect(await t.query(rooms.play, { code })).toEqual({ cells: "", tentative: [1] });
  expect(await t.run((ctx) => ctx.db.query("puzzles").unique())).toEqual(original);
  await expect(
    t.mutation(rooms.write, { code, token, cell: 1, clue: mini.clues.length, value: "A" }),
  ).rejects.toThrow("Choose a clue");
  await t.mutation(rooms.leave, { code, token });
  await expect(t.mutation(rooms.setTentative, { ...args, tentative: false })).rejects.toThrow(
    "Rejoin room",
  );
  expect(await t.query(rooms.play, { code })).toEqual({ cells: "", tentative: [1] });
});
