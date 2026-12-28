import { expect, it } from "vite-plus/test";
import { sample } from "./fixtures/newspaper";
import { mini, arrows } from "./fixtures/minis";
import { assemble } from "../src/lib/reader";
import { crossingClue, crossword, gridFor, step } from "../src/lib/puzzle";
import { inspect, roomPuzzle } from "../src/lib/proof";

it("keeps the 96 synthetic definitions, split order, bends and punctuation intact", () => {
  const { grid, ready } = inspect(sample);
  expect(ready).toBe(true);
  expect(grid.total).toBe(273);
  expect(grid.entries.filter((x) => x.clues.length)).toHaveLength(63);
  expect(grid.entries.filter((x) => x.clues.length === 2)).toHaveLength(33);
  expect(sample.clues).toHaveLength(96);
  expect(sample.clues.filter((c) => step(sample, c.cell!, c.dir) !== c.start)).toHaveLength(13);
  expect(grid.entries[2].clues.map((i) => grid.words[i])).toEqual([
    [1, 17, 33, 49, 65],
    [18, 34, 50, 66],
  ]);
  expect(grid.words[sample.clues.findIndex((c) => c.cell === 20)]).toEqual([19, 18, 17, 16]);
  expect(sample.clues.filter((c) => c.cell === 92).map((c) => c.text)).toEqual([
    "מעבר בין איים",
    "בין הגלים נמצא...",
  ]);
  expect(sample.clues.find((c) => c.cell === 153)?.text).toBe("קו חוף");
  expect(sample.clues.find((c) => c.cell === 184)?.text).toBe("רוח __ ≈ משב __");
  expect(sample.clues.find((c) => c.cell === 5)?.text).toBe("קולו של גּוֹזָל רעב");
});

it("assigns every English answer and regenerates crossword numbering without wrapping", () => {
  for (const p of [mini, arrows]) {
    const { grid, ready } = inspect(p);
    expect(ready).toBe(true);
    expect(grid.entries.every((e, i) => !grid.empty(i) || e.words.length === 2)).toBe(true);
  }
  expect(crossword(mini).clues).toEqual(mini.clues.map((c) => ({ ...c, uncertain: true })));
  const rtl = crossword({ ...mini, direction: "rtl", clues: [] });
  expect(rtl.clues[0]).toMatchObject({ start: 3, dir: "left", number: 1 });
  expect(gridFor(rtl).words[0]).toEqual([3, 2, 1]);
  expect(step(rtl, 5, "left")).toBe(-1);
});

it("turns at the same square by clue ID even when two clues share a number", () => {
  const shared = gridFor(mini).entries[1].words;
  expect(crossingClue(shared, 0)).toBe(1);
  expect(crossingClue(shared, 1)).toBe(0);
  const hebrew = gridFor(sample).entries[45].words;
  expect(crossingClue(hebrew, 11)).toBe(17);
  expect(crossingClue(hebrew, 17)).toBe(11);
  expect(crossingClue(hebrew, -1)).toBeUndefined();
  expect(crossingClue([0], 0)).toBeUndefined();
  expect(crossingClue([], -1)).toBeUndefined();
});

it("uses printed cell IDs rather than model order, retaining missing halves for repair", () => {
  const scan = {
    ...arrows,
    bounds: { x: 0, y: 0, width: 700, height: 700 },
    clueCells: [1, 25],
    confidence: 1,
    arrows: arrows.clues.map((c) => ({ ...c, cell: c.cell! })),
  };
  const assembled = assemble(
    scan,
    {
      cells: [
        { id: 25, clues: ["A __ Z"], uncertain: false },
        { id: 1, clues: ["Gym pants"], uncertain: false },
      ],
    },
    "arrowword",
  );
  expect(assembled.clues).toEqual([
    { text: "Gym pants", cell: 1, dir: "down", start: 8, uncertain: false },
    { text: "A __ Z", cell: 25, dir: "right", start: 26, uncertain: true },
    { text: "", cell: 25, dir: "down", start: 32, uncertain: true },
  ]);
  expect(inspect(assembled).ready).toBe(false);
});

it("prevents an invalid or missing clue from passing review", () => {
  for (const patch of [
    { start: 2 },
    { start: 150 },
    { text: " " },
    { dir: "up" as const },
    { start: 1, dir: "down" as const },
  ]) {
    const p = structuredClone(sample);
    Object.assign(p.clues[0], patch);
    expect(inspect(p).ready).toBe(false);
    expect(roomPuzzle(p)).toBeNull();
  }
});

it("requires each flagged clue to be confirmed and keeps all clue paths intact", () => {
  const p = structuredClone(sample);
  p.clues.forEach((c) => (c.uncertain = true));
  const proof = inspect(p);
  expect(proof.ready).toBe(false);
  expect(proof.count).toBe(96);
  expect(roomPuzzle(p)).toBeNull();
  p.clues.slice(1).forEach((c) => (c.uncertain = false));
  expect(inspect(p).count).toBe(1);
  expect(roomPuzzle(p)).toBeNull();
  p.clues[0].uncertain = false;
  const room = roomPuzzle(p)!;
  expect(room.clues).toEqual(sample.clues.map((c) => ({ ...c, uncertain: false })));
  expect(inspect(p).ready).toBe(true);
});
