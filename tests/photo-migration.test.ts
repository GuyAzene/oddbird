/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { expectPhotos, newspaperWithPhotos } from "./fixtures/photos";
import { sample } from "./fixtures/newspaper";

const modules = import.meta.glob("../convex/**/*.ts");

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function oldRoom(images: Record<string, string>) {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const code = await t.mutation(api.rooms.create, { puzzle: sample });
  await t.mutation(api.rooms.write, { code, cell: 1, value: "א" });
  const meta = await t.run(async ({ db }) => {
    const row = (await db.query("puzzles").unique())!;
    const photos = await db.insert("sources", { code, images });
    await db.patch("puzzles", row._id, { photos });
    return { ...row, photos };
  });
  return { t, code, meta };
}

it("verifies the print before conversion, preserving the invite, answers, source ID and expiry", async () => {
  const puzzle = newspaperWithPhotos();
  const { t, code, meta } = await oldRoom(puzzle.sources);
  const run = (dryRun: boolean) => t.action(internal.photos.migrate, { dryRun });
  expect(await run(true)).toEqual({ scanned: 1, matched: 1, updated: 0 });
  expect((await t.query(api.rooms.open, { code }))?.puzzle).toEqual(puzzle);
  expect(await t.run(({ db }) => db.system.query("_storage").first())).toBeNull();
  await t.mutation(api.rooms.create, { puzzle });
  expect(await run(false)).toEqual({ scanned: 2, matched: 1, updated: 1 });
  expect(await run(false)).toEqual({ scanned: 2, matched: 0, updated: 0 });
  expect(await t.run(({ db }) => db.get("puzzles", meta._id))).toEqual(meta);
  expect(await t.query(api.rooms.letters, { code })).toEqual([{ cell: 1, value: "א" }]);
  await expectPhotos(t, code, puzzle, { "0": puzzle.sources["0"] });
  expect(await t.run(({ db }) => db.system.query("_storage").take(20))).toHaveLength(16);
});

it("rolls back the original document and every staged file if a legacy image fails verification", async () => {
  const { sources } = newspaperWithPhotos();
  sources["2"] = sources["2"].replace("image/jpeg", "image/test");
  const { t, meta } = await oldRoom(sources);
  await expect(
    t.mutation(internal.photos.migratePage, { dryRun: false, cursor: null }),
  ).rejects.toThrow("Photo verification failed");
  expect(await t.run(({ db }) => db.system.query("_storage").first())).toBeNull();
  expect(await t.run(({ db }) => db.get("sources", meta.photos))).toMatchObject({
    images: sources,
  });
  expect(await t.run(({ db }) => db.get("boards", meta.board))).not.toHaveProperty("preview");
});
