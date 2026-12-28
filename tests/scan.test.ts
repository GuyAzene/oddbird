import { expect, it } from "vite-plus/test";
import { cellBounds, scanImage } from "../src/lib/scan";

// Make small, deterministic fixtures without a DOM, fonts or the original newspaper images.
function sheet() {
  const cols = 7,
    rows = 5,
    margin = 20,
    pitch = 80;
  const width = cols * pitch + 2 * margin;
  const height = rows * pitch + 2 * margin;
  const data = new Uint8ClampedArray(4 * width * height).fill(255);
  const image: ImageData = { width, height, data, colorSpace: "srgb" };

  function ink(x: number, y: number, w: number, h: number) {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const pos = ((margin + y + j) * width + margin + x + i) * 4;
        data.fill(40, pos, pos + 3);
      }
  }

  function grid() {
    for (let x = 0; x <= cols; x++) ink(x * pitch - 1, 0, 2, rows * pitch);
    for (let y = 0; y <= rows; y++) ink(0, y * pitch - 1, cols * pitch, 2);
  }

  return { image, grid, ink };
}

it("rejects an image without a repeating grid", () => {
  const { image, ink } = sheet();
  ink(0, 60, 400, 2);
  expect(scanImage(image)).toBeNull();
});

it("distinguishes solid crossword blocks from corner numbers and locates crops", () => {
  const { image, grid, ink } = sheet();
  grid();
  ink(80, 80, 80, 80);
  ink(240, 240, 160, 80);
  ink(5, 5, 8, 10);
  ink(165, 5, 25, 24);
  const scan = scanImage(image);
  expect(scan).toMatchObject({ rows: 5, cols: 7, blocks: [8, 24, 25], clueCells: [], arrows: [] });
  const crop = cellBounds(scan!, 8);
  expect(Math.abs(crop.x - 100)).toBeLessThan(3);
  expect(Math.abs(crop.y - 100)).toBeLessThan(3);
  expect(crop.width).toBeCloseTo(80, -1);
  expect(crop.height).toBeCloseTo(80, -1);
});

it("detects left-to-right play and supports a crop from manually supplied grid dimensions", () => {
  const { image, grid, ink } = sheet();
  grid();
  // Only a single letter and a short underline in the clue cell.
  ink(30, 34, 2, 11);
  ink(36, 46, 14, 1);
  ink(80, 39, 10, 2);
  for (let x = 0; x < 10; x++) ink(89 + x, 35 + Math.floor(x / 2), 1, 10 - 2 * Math.floor(x / 2));
  expect(scanImage(image)).toMatchObject({
    direction: "ltr",
    clueCells: [0],
    arrows: [{ cell: 0, start: 1, dir: "right" }],
  });
  const bounds = { x: 20, y: 20, width: 560, height: 400 };
  expect(cellBounds({ rows: 5, cols: 7, bounds }, 10)).toEqual({
    x: 260,
    y: 100,
    width: 80,
    height: 80,
  });
});

it("detects a split clue, a bent arrow and right-to-left play using pixels alone", () => {
  const { image, grid, ink } = sheet();
  grid();
  // Split clue in the top row, with a bent down arrow to its left.
  ink(320, 40, 80, 2);
  ink(334, 20, 48, 6);
  ink(334, 55, 48, 6);
  ink(310, 22, 10, 2);
  ink(309, 22, 2, 12);
  for (let y = 0; y < 10; y++) ink(305 + Math.floor(y / 2), 32 + y, 10 - 2 * Math.floor(y / 2), 1);
  // Second half points straight down.
  ink(359, 80, 2, 10);
  for (let y = 0; y < 10; y++) ink(355 + Math.floor(y / 2), 88 + y, 10 - 2 * Math.floor(y / 2), 1);
  // Single clue in row two points left.
  ink(176, 116, 48, 8);
  ink(150, 119, 10, 2);
  for (let x = 0; x < 10; x++) ink(151 - x, 115 + Math.floor(x / 2), 1, 10 - 2 * Math.floor(x / 2));
  expect(scanImage(image)).toMatchObject({
    direction: "rtl",
    clueCells: [4, 9],
    blocks: [],
    arrows: [
      { cell: 4, start: 3, dir: "down" },
      { cell: 4, start: 11, dir: "down" },
      { cell: 9, start: 8, dir: "left" },
    ],
  });
});
