import { expect, it } from "vite-plus/test";
import { boardSizes } from "../src/lib/zoom";

const newspaper = { rows: 21, cols: 16 };

it("uses the full desktop pane and follows its limiting dimension on resize", () => {
  const tall = boardSizes(newspaper, 892, 1350, false);
  const short = boardSizes(newspaper, 892, 940, false);
  expect(tall.normal * tall.defaultZoom).toBe(54);
  expect(short.normal * short.defaultZoom).toBeCloseTo(44);
  expect(short.fitted).toBe(44);
});

it("keeps a tall puzzle readable on a laptop while Map still fits every row", () => {
  const { fitted, normal, defaultZoom } = boardSizes(newspaper, 780, 630, false);
  expect(normal * defaultZoom).toBeCloseTo(42);
  expect(fitted * newspaper.rows + 16).toBeCloseTo(630);
});

it("fits the width on narrow desktops until the letters would become too small", () => {
  const narrow = boardSizes(newspaper, 616, 620, false);
  expect(narrow.normal * narrow.defaultZoom * newspaper.cols + 16).toBeCloseTo(616);
  const wide = boardSizes({ rows: 12, cols: 40 }, 616, 620, false);
  expect(wide.normal * wide.defaultZoom).toBeCloseTo(32);
});

it("caps miniature grids on large screens and keeps the 58% phone default", () => {
  const mini = { rows: 5, cols: 5 };
  const sizes = boardSizes(mini, 892, 1350, false);
  expect(sizes.normal * sizes.defaultZoom).toBe(100);
  for (const puzzle of [mini, newspaper]) {
    expect(boardSizes(puzzle, 390, 400, true).defaultZoom).toBe(0.58);
  }
});
