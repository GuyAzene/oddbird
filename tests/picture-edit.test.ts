import { expect, it } from "vite-plus/test";
import {
  markPicture,
  pictureRect,
  pictureStarts,
  removePicture,
  resizeGrid,
} from "../src/lib/pictureEdit";
import { pictureCells, type Puzzle } from "../src/lib/puzzle";
import { inspect } from "../src/lib/proof";

const puzzle: Puzzle = {
  title: "Pictures",
  kind: "arrowword",
  rows: 4,
  cols: 6,
  direction: "rtl",
  blocks: [4, 23],
  clues: [
    { cell: 10, start: 9, dir: "left", text: "Ink misread as a clue" },
    { cell: 3, start: 4, dir: "right", text: "Check this arrow" },
  ],
};

it("marks a picture from either diagonal and leaves outside clues visible for correction", () => {
  const picture = pictureRect(6, 11, 4);
  expect(picture).toEqual({ cell: 4, cols: 2, rows: 2 });
  expect(pictureRect(6, 5, 10)).toEqual(picture);
  const next = markPicture(puzzle, picture)!;
  expect(next.blocks).toEqual([23]);
  expect(next.clues).toEqual([puzzle.clues[1]]);
  expect(inspect(next).pending).toEqual([true]);
  expect(markPicture(next, pictureRect(6, 0, 10))).toBeNull();
  expect(puzzle.blocks).toEqual([4, 23]);
  expect(puzzle.clues).toHaveLength(2);
});

it("allows first letters along the picture edge without wrapping rows or crossing blocks", () => {
  const picture = pictureRect(6, 4, 11);
  const next = markPicture(puzzle, picture)!;
  expect(pictureStarts(next, picture)).toEqual([
    { cell: 10, start: 9, dir: "left" },
    { cell: 10, start: 16, dir: "down" },
    { cell: 11, start: 17, dir: "down" },
  ]);
});

const withArrows: Puzzle = {
  ...puzzle,
  blocks: [],
  pictures: [pictureRect(6, 4, 11), pictureRect(6, 6, 19)],
  clues: [
    { cell: 10, start: 9, dir: "left", text: "תמונה 1" },
    { cell: 7, start: 8, dir: "down", text: "תמונה 2" },
    { cell: 19, start: 20, dir: "right", text: "Custom label" },
  ],
};

it("removes the picture and its arrows, renumbering only default labels", () => {
  const next = removePicture(withArrows, withArrows.pictures![0]);
  expect(next.clues.map((c) => c.text)).toEqual(["תמונה 1", "Custom label"]);
  expect(pictureCells(next.pictures![0], 6)).toEqual([6, 7, 12, 13, 18, 19]);
});

it("remaps picture edges on resize and reopens the confirmation for an altered crop", () => {
  const next = resizeGrid(withArrows, { rows: 3, cols: 4, kind: "arrowword", direction: "ltr" });
  expect(next.pictures).toEqual([{ cell: 4, rows: 2, cols: 2 }]);
  expect(next.clues).toEqual([
    { cell: 5, start: 6, dir: "down", text: "Picture 1", uncertain: true },
  ]);
  expect(inspect(next).pending).toEqual([true]);
});
