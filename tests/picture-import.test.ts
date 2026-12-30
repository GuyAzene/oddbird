/// <reference types="vite/client" />
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { inspect, roomPuzzle } from "../src/lib/proof";
import { crossword, gridFor, pictureAt, type Puzzle } from "../src/lib/puzzle";
import { assemble, importPuzzle } from "../src/lib/reader";
import * as scanner from "../src/lib/scan";
import { pictureContextCrop, sourcesFor } from "../src/lib/sources";
import { expectPhotos, photo } from "./fixtures/photos";

const modules = import.meta.glob("../convex/**/*.ts");
const pic = { cell: 2, rows: 2, cols: 2 };
const scan: scanner.ScanResult = {
  rows: 4,
  cols: 4,
  blocks: [],
  pictures: [pic],
  direction: "rtl",
  confidence: 1,
  bounds: { x: 0, y: 0, width: 320, height: 320 },
  clueCells: [11, 15],
  arrows: [11, 15, 2, 6].map((cell) => ({ cell, start: cell - 1, dir: "left" })),
};

function puzzle(): Puzzle {
  return {
    ...assemble(scan, {}, "arrowword"),
    title: "Two arrows",
    clues: scan.arrows!.map((arrow) => ({ ...arrow, text: "Test" })),
    sources: { pic2: photo, 11: photo, 15: photo },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.useRealTimers();
});

it("keeps each picture arrow pending without asking the model for a description or a reread", async () => {
  const canvas = createCanvas(320, 320);
  const file = new File([new Uint8Array(canvas.toBuffer("image/png"))], "grid.png");
  vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
  vi.stubGlobal("createImageBitmap", async (f: File) =>
    Object.assign(await loadImage(Buffer.from(await f.arrayBuffer())), { close() {} }),
  );
  vi.spyOn(scanner, "scanImage").mockReturnValue(scan);
  const request = vi.fn(async () =>
    Response.json({
      direction: "rtl",
      cells: [1, 2].map((id) => ({ id, clues: ["בדיקה"], uncertain: false })),
    }),
  );
  vi.stubGlobal("fetch", request);
  const draft = await importPuzzle(file, () => {}, new AbortController().signal, "local");
  expect(request).toHaveBeenCalledTimes(1);
  expect(draft.autoReview).toBeUndefined();
  const p = draft.puzzle;
  expect(p.clues.slice(2)).toEqual([
    { cell: 2, start: 1, dir: "left", text: "תמונה 1", uncertain: true },
    { cell: 6, start: 5, dir: "left", text: "תמונה 1", uncertain: true },
  ]);
  expect(inspect(p).pending).toEqual([false, false, true, true]);
  expect(roomPuzzle(p)).toBeNull();
  p.clues[2].uncertain = false;
  expect(roomPuzzle(p)).toBeNull();
  p.clues[3].uncertain = false;
  expect(roomPuzzle(p)).not.toBeNull();
});

it("saves one continuous crop for a picture shared by two clues and keeps context local", async () => {
  vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
  const source = createCanvas(320, 320) as unknown as HTMLCanvasElement;
  const ctx = source.getContext("2d")!;
  ctx.fillStyle = "red";
  ctx.fillRect(160, 0, 160, 160);
  const crops = sourcesFor(source, scan, puzzle())!;
  expect(Object.keys(crops).sort()).toEqual(["11", "15", "pic2"]);
  expect(await loadImage(crops.pic2)).toMatchObject({ width: 160, height: 160 });
  expect(await loadImage(pictureContextCrop(source, scan, puzzle(), pic))).toMatchObject({
    width: 200,
    height: 200,
  });
  const manual = sourcesFor(source, null, puzzle())!;
  expect(manual.pic2).toBe(crops.pic2);
  expect(Object.keys(manual).sort()).toEqual(["page", "pic2"]);
});

it("keeps all picture cells out of numbered words, even for a picture without arrows", () => {
  const p = crossword({ ...puzzle(), kind: "crossword", clues: [] });
  const grid = gridFor(p);
  expect(grid.total).toBe(12);
  expect(grid.words.flat().some((i) => pictureAt(p, i))).toBe(false);
  expect(grid.words).toContainEqual([1, 0]);
  expect(grid.words).toContainEqual([11, 15]);
  expect(grid.words).toContainEqual([10, 14]);
});

it("rechecks a numbered clue when marking a picture changes its printed number", () => {
  const p = crossword({ ...puzzle(), direction: "ltr", pictures: [], clues: [] });
  for (const clue of p.clues) {
    clue.text = String(clue.number);
    clue.uncertain = false;
  }
  const find = (board: Puzzle) => board.clues.find((c) => c.start === 2 && c.dir === "down");
  expect(find(crossword(p))).toMatchObject({ number: 3, text: "3", uncertain: false });
  const revised = crossword({ ...p, pictures: [{ ...pic, cell: 0 }] });
  expect(find(revised)).toMatchObject({ number: 1, text: "3", uncertain: true });
});

it("loads photos separately from print, excludes their squares from writes and keeps live answers small", async () => {
  vi.useFakeTimers();
  const t = convexTest({ schema, modules });
  const p = puzzle();
  const code = await t.mutation(api.rooms.create, { puzzle: p });
  const opened = await expectPhotos(t, code, p, { "11": photo });
  expect(opened.groups).toContainEqual(["pic2"]);
  for (const cell of [2, 3, 6, 7]) {
    await expect(t.mutation(api.rooms.write, { code, cell, value: "א" })).rejects.toThrow(
      "open cell",
    );
  }
  await t.mutation(api.rooms.write, { code, cell: 5, value: "א" });
  expect(await t.query(api.rooms.letters, { code })).toEqual([{ cell: 5, value: "א" }]);
  expect(await t.query(api.rooms.play, { code, roomId: opened.roomId })).not.toHaveProperty(
    "pictures",
  );
});

it("rejects invalid picture boundaries, missing JPEGs, overlaps and answers inside the picture", async () => {
  const t = convexTest({ schema, modules });
  const create = (changes: Partial<Puzzle>) =>
    t.mutation(api.rooms.create, { puzzle: { ...puzzle(), ...changes } });
  for (const props of [{ rows: -1 }, { rows: 5000000 }, { cols: 1.5 }, { cols: 3 }, { cell: 15 }]) {
    await expect(create({ pictures: [{ ...pic, ...props }] })).rejects.toThrow("outside the grid");
  }
  await expect(create({ sources: undefined })).rejects.toThrow("picture is missing");
  await expect(create({ sources: { pic2: "not an image" } })).rejects.toThrow("JPEG");
  await expect(create({ pictures: [pic, pic] })).rejects.toThrow("overlap");
  await expect(create({ blocks: [7] })).rejects.toThrow("overlap");
  await expect(
    create({ clues: [{ cell: 2, start: 3, dir: "right", text: "Photo" }] }),
  ).rejects.toThrow("open cell");
});
