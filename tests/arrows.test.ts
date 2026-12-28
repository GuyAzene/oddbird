import { expect, it } from "vite-plus/test";
import { startsFor } from "../src/lib/arrows";
import { gridFor } from "../src/lib/puzzle";
import { mini } from "./fixtures/minis";
import { sample } from "./fixtures/newspaper";

it("anchors tags to the matching half of a Hebrew clue and preserves bent arrows", () => {
  const starts = startsFor(sample, gridFor(sample));
  // Clues 17 and 18 share a tile. Only the straight left arrow has room for a tag.
  expect(starts[46][0]).toMatchObject({ id: 17, arrow: { tag: { x: 87, y: 25 } } });
  expect(starts[63][0]).toMatchObject({ id: 18, arrow: { tag: undefined } });
  // Two guessed words can also start in the same square.
  expect(starts[68].map(({ arrow }) => arrow?.tag)).toEqual([
    { x: 50, y: 13 },
    { x: 87, y: 25 },
  ]);
});

it("keeps both directions available at a shared crossword number", () => {
  expect(startsFor(mini, gridFor(mini))[5]).toEqual([
    { id: 4, number: 4, arrow: undefined },
    { id: 5, number: 4, arrow: undefined },
  ]);
});
