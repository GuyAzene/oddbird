import { afterEach, expect, it, vi } from "vite-plus/test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { assemble, detail, importPuzzle } from "../src/lib/reader";
import { combineReadings } from "../research/ocr/legacy";
import { dividerRow } from "../src/lib/sheet";
import { inspect, roomPuzzle } from "../src/lib/proof";
import type { ScanResult } from "../src/lib/scan";

afterEach(() => vi.unstubAllGlobals());

function mockPhoto() {
  const c = createCanvas(240, 240);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 240, 240);
  const file = new File([new Uint8Array(c.toBuffer("image/png"))], "test.png");
  vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
  vi.stubGlobal("createImageBitmap", async (blob: File) =>
    Object.assign(await loadImage(Buffer.from(await blob.arrayBuffer())), { close() {} }),
  );
  return file;
}

it("submits even a byte-identical reupload to OCR and uses its new output", async () => {
  const file = mockPhoto();
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    expect(url).toBe("/api/read");
    expect(options.cache).toBe("no-store");
    return Response.json({
      direction: "ltr",
      rows: 2,
      cols: 2,
      blocks: [],
      clues: [{ cell: 0, dir: "right", start: 1, text: "Scan " + ++count, uncertain: false }],
    });
  });
  let count = 0;
  vi.stubGlobal("fetch", fetch);
  const read = async () =>
    (await importPuzzle(file, () => {}, new AbortController().signal)).puzzle.clues[0].text;
  expect(await read()).toBe("Scan 1");
  expect(await read()).toBe("Scan 2");
  expect(fetch).toHaveBeenCalledTimes(2);
});

const scan: ScanResult = {
  rows: 2,
  cols: 2,
  confidence: 1,
  bounds: { x: 0, y: 0, width: 100, height: 100 },
  blocks: [3],
  direction: "ltr",
  clueCells: [0],
  arrows: [
    { cell: 0, start: 1, dir: "right" },
    { cell: 0, start: 2, dir: "down" },
  ],
};
const reading = (clues: string[]) => ({ cells: [{ id: 0, clues, uncertain: false }] });

it("keeps the complete numbered Hebrew clue when the reader identifies a split word", () => {
  const grid = { ...scan, direction: "rtl" as const, cols: 21, blocks: [], clueCells: [] };
  const expected = 'קוטפים פרחים בשדה (עפ"י המפה) (7)';
  for (const text of [expected, expected.replace("פרחים", "פר\u00ad\nחים")]) {
    const clue = { number: 22, dir: "left" as const, start: 41, cell: null, text };
    const result = assemble(grid, { clues: [clue] }, "crossword");
    expect(result.clues.find((c) => c.number === 22)).toMatchObject({
      text: expected,
      uncertain: false,
    });
  }
});

it.each([
  ["פרָ\u00adחִים", "פרָחִים"],
  ["בית-ספר בתל־\r\nאביב", "בית-ספר בתל־אביב"],
  ["בן-גוריון –\nראש הממשלה", "בן-גוריון – ראש הממשלה"],
  ["פר-חים, ה-90, 5−3, 3–4, __", "פר-חים, ה-90, 5−3, 3–4, __"],
  ["well-known\nword", "well-known word"],
])("preserves meaningful clue punctuation in %s", (raw, text) => {
  const draft = assemble(scan, reading([raw, "נפרד"]), "arrowword");
  expect(draft.clues[0]).toMatchObject({ text, uncertain: false });
  expect(draft.clues[1]).toMatchObject({ text: "נפרד", uncertain: false });
});

it("suggests a check for unresolved hyphens without guessing or blocking play", () => {
  const draft = assemble(scan, reading(["פר- חים", "בית-\nספר"]), "arrowword");
  expect(draft.clues.map((c) => c.text)).toEqual(["פר- חים", "בית-ספר"]);
  expect(inspect(draft)).toMatchObject({ ready: true, suggestions: [true, true] });
  expect(roomPuzzle(draft)?.clues[0].text).toBe("פר- חים");
});

it("retains the reader's uncertainty on a close-up even with no visible space", async () => {
  const clue = { text: "דו-משמעי", uncertain: true };
  vi.stubGlobal("fetch", async () => Response.json(clue));
  expect(await detail(mockPhoto())).toEqual(clue);
});

it("reproduces the original two-reader baseline for the research comparison", () => {
  const { puzzle, alternatives } = combineReadings(
    scan,
    "arrowword",
    reading(["this thing", ""]),
    reading(["this _ _ thing", "Bottom"]),
  );
  expect(puzzle.clues.map((c) => c.text)).toEqual(["this __ thing", "Bottom"]);
  expect(alternatives).toEqual(["this thing", ""]);
  expect(inspect(puzzle).ready).toBe(true);
  expect(roomPuzzle(puzzle)?.clues.every((c) => !c.uncertain)).toBe(true);
  const missing = combineReadings(scan, "arrowword", reading(["hi", ""]), reading(["hi", ""]));
  expect(roomPuzzle(missing.puzzle)).toBeNull();
});

it("distinguishes a slanted separator between clues from a short printed blank", () => {
  const ctx = createCanvas(200, 200).getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 200, 200);
  ctx.fillStyle = "black";
  ctx.fillRect(60, 94, 50, 2);
  const split = () => dividerRow(ctx.getImageData(0, 0, 200, 200) as ImageData);
  expect(split()).toBeNull();
  for (let x = 0; x < 200; x++) ctx.fillRect(x, 60 + Math.round(x / 50), 1, 2);
  expect(Math.abs(split()! - 62)).toBeLessThan(3);
});
