import { afterEach, expect, it, vi } from "vite-plus/test";
import { createCanvas, Image, loadImage, Path2D } from "@napi-rs/canvas";
import { startsFor } from "../src/lib/arrows";
import { displayClue } from "../src/lib/blanks";
import { puzzleImage } from "../src/lib/export";
import { gridFor, pictureKey, type Puzzle } from "../src/lib/puzzle";
import { arrows, mini } from "./fixtures/minis";
import { sample } from "./fixtures/newspaper";

function browserCanvas() {
  const canvas = createCanvas(1, 1);
  const ctx = canvas.getContext("2d");
  vi.stubGlobal("Image", Image);
  vi.stubGlobal("Path2D", Path2D);
  vi.stubGlobal("document", { fonts: { ready: Promise.resolve() }, createElement: () => canvas });
  vi.stubGlobal("getComputedStyle", () => ({
    fontFamily: "sans-serif",
    getPropertyValue: (name: string) => (name === "--display" ? "sans-serif" : "#281b35"),
  }));
  return {
    canvas,
    text: vi.spyOn(ctx, "fillText"),
    image: vi.spyOn(ctx, "drawImage"),
    arrows: vi.spyOn(ctx, "stroke"),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("draws every Hebrew definition, split, bend and blank on a full-resolution PNG", async () => {
  const { canvas, text, arrows } = browserCanvas();
  const labels = startsFor(sample, gridFor(sample));
  expect(labels[1][0].arrow).toMatchObject({ x: 100, y: 25, tipX: -13, tipY: 9, angle: 90 });
  expect(labels[18][0].arrow).toMatchObject({ x: 50, y: 0, angle: 90 });
  const blob = await puzzleImage(sample, { 334: "א" }, "מערכת תשבצי הנמל · גיליון סוף־השבוע");
  const png = new DataView(await blob.arrayBuffer());
  expect(blob.type).toBe("image/png");
  expect(png.getUint32(0)).toBe(0x89504e47);
  expect(png.getUint32(16)).toBeGreaterThan(2000);
  expect(png.getUint32(20)).toBeLessThanOrEqual(3200);
  expect(canvas.width).toBe(1);
  expect(arrows).toHaveBeenCalledTimes(sample.clues.length);
  const lines = text.mock.calls.map(([line]) => line).join(" ");
  expect(lines).toContain("מערכת תשבצי הנמל · גיליון סוף־השבוע");
  expect(text.mock.calls.some(([line]) => line === "א")).toBe(true);
  for (const clue of sample.clues) expect(lines).toContain(displayClue(clue.text));
});

it("preserves filled letters and crossword numbers without inserting answers in blocks", async () => {
  const { text, arrows } = browserCanvas();
  await puzzleImage(mini, { 0: "X", 1: "A", 23: "Y" });
  expect(arrows).not.toHaveBeenCalled();
  expect(text.mock.calls.map(([line]) => line)).toEqual([
    mini.title,
    "1",
    "A",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "Y",
  ]);
});

it("prints a supplied clue tile, skips the full-page scan and types all remaining clues", async () => {
  const { image, text } = browserCanvas();
  const crop = createCanvas(24, 24).toDataURL("image/jpeg");
  await puzzleImage({ ...arrows, sources: { 1: crop, page: crop } }, {});
  expect(image).toHaveBeenCalledTimes(1);
  const lines = text.mock.calls.map(([line]) => line).join(" ");
  expect(lines).not.toContain("Gym pants");
  expect(lines).toContain("A ― Z");
  expect(lines).toContain("For each");
});

const picture = { cell: 6, rows: 2, cols: 2 };
const pictured: Puzzle = {
  rows: 3,
  cols: 4,
  blocks: [],
  title: "",
  direction: "rtl",
  kind: "arrowword",
  clues: [
    { cell: 3, start: 2, dir: "left", text: "שמש" },
    { cell: 6, start: 5, dir: "left", text: "תמונה 1" },
    { cell: 10, start: 9, dir: "left", text: "תמונה 1" },
  ],
  pictures: [picture],
};

it.each(["Type", "Print"])("draws a picture across interior rules in %s mode", async (mode) => {
  const { image, arrows, text } = browserCanvas();
  const crop = createCanvas(32, 32);
  const ctx = crop.getContext("2d");
  ctx.fillStyle = "red";
  ctx.fillRect(0, 0, 32, 32);
  const jpeg = crop.toDataURL("image/jpeg");
  const sources: Record<string, string> = { [pictureKey(picture)]: jpeg };
  if (mode === "Print") sources[3] = jpeg;
  const png = await puzzleImage({ ...pictured, sources }, { 5: "א", 6: "X" });
  expect(image).toHaveBeenCalledTimes(mode === "Print" ? 2 : 1);
  expect(arrows).toHaveBeenCalledTimes(3);
  expect(text.mock.calls.map(([line]) => line)).toEqual(mode === "Print" ? ["א"] : ["שמש", "א"]);

  // Sample the exported image at the internal intersection of the four squares.
  const result = await loadImage(Buffer.from(await png.arrayBuffer()));
  const output = createCanvas(result.width, result.height).getContext("2d");
  output.drawImage(result, 0, 0);
  const scale = result.width / 460;
  const pixels = output.getImageData(Math.round(330 * scale), Math.round(230 * scale), 2, 2);
  for (let i = 0; i < pixels.data.length; i += 4) expect(pixels.data[i]).toBeGreaterThan(240);
});

it("rejects an incomplete export instead of silently losing a picture clue", async () => {
  browserCanvas();
  await expect(puzzleImage(pictured, {})).rejects.toThrow("picture");
});

it("releases the bitmap if a mobile browser cannot encode it", async () => {
  const { canvas } = browserCanvas();
  vi.spyOn(canvas, "toBlob").mockImplementation((done) => done(null));
  await expect(puzzleImage(mini, {})).rejects.toThrow("puzzle image");
  expect(canvas.width).toBe(1);
  expect(canvas.height).toBe(1);
});
