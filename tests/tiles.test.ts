import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import type { ScanResult } from "../src/lib/scan";
import { cellTiles, tileSheet, type Tile } from "../src/lib/tiles";

const allocated: HTMLCanvasElement[] = [];
function browserCanvas(c: Canvas) {
  return c as unknown as HTMLCanvasElement;
}
beforeEach(() => {
  vi.stubGlobal("document", {
    createElement: () => {
      const c = browserCanvas(createCanvas(1, 1));
      allocated.push(c);
      return c;
    },
  });
});
afterEach(() => {
  allocated.length = 0;
  vi.unstubAllGlobals();
});

const scan: ScanResult = {
  rows: 2,
  cols: 2,
  bounds: { x: 0, y: 0, width: 404, height: 408 },
  clueCells: [0],
  arrows: [
    { cell: 0, start: 1, dir: "right" },
    { cell: 0, start: 2, dir: "down" },
  ],
  direction: "ltr",
  confidence: 1,
  blocks: [],
};

function source(divider: boolean) {
  const ctx = createCanvas(404, 408).getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 404, 408);
  ctx.fillStyle = "#162036";
  ctx.fillRect(30, 20, 30, 35);
  ctx.fillRect(145, 140, 30, 35);
  if (divider) ctx.fillRect(0, 79, 202, 2);
  return browserCanvas(ctx.canvas);
}

function checkReleased(tiles: Tile[]) {
  const live = allocated.filter((c) => c.width > 1 || c.height > 1);
  expect(live).toHaveLength(tiles.length);
  tiles.forEach(({ crop }, i) => expect(live[i]).toBe(crop));
}

it("keeps asymmetric split halves in reading order with consecutive identifiers", () => {
  const tiles = cellTiles(source(true), scan, 0, 39);
  expect(tiles).toMatchObject([
    { id: 39, cell: 0, slot: 0, count: 1 },
    { id: 40, cell: 0, slot: 1, count: 1 },
  ]);
  const [a, b] = tiles.map((t) => t.crop);
  expect(a.height).toBeLessThan(b.height);
  expect(a.getContext("2d")!.getImageData(50, 40, 1, 1).data[0]).toBeLessThan(40);
  expect(b.getContext("2d")!.getImageData(210, 100, 1, 1).data[0]).toBeLessThan(40);
  expect(tileSheet(tiles)).toMatch(/^data:image\/jpeg;base64,/);
  checkReleased(tiles);
});

it("keeps the whole two-arrow cell and both definitions when the divider is missing", () => {
  const tiles = cellTiles(source(false), scan, 0, 24);
  expect(tiles).toMatchObject([{ id: 24, cell: 0, slot: 0, count: 2 }]);
  const crop = tiles[0].crop;
  expect([crop.width, crop.height]).toEqual([288, 291]);
  expect(tileSheet(tiles) === tileSheet([{ ...tiles[0], count: 1 }])).toBe(false);
  checkReleased(tiles);
});

it.each([0, 1])("ignores interior rules when there are %i detected arrows", (n) => {
  const tiles = cellTiles(source(true), { ...scan, arrows: scan.arrows?.slice(0, n) }, 0, 8);
  expect(tiles).toMatchObject([{ id: 8, cell: 0, slot: 0, count: 1 }]);
  checkReleased(tiles);
});

// Load the standalone lab module only when testing local reference files.
type Page = { source: Canvas; scan: ScanResult | null };
type LabCrop = { id: number; arrow: { cell: number }; crop: Canvas };
const labUrl = new URL("../research/ocr/page.mjs", import.meta.url);
for (const [page, available] of [
  ["screen", process.env.REFERENCE_SCREEN],
  ["phone", process.env.REFERENCE_PRINT],
  ["english", process.env.REFERENCE_ENGLISH],
] as const) {
  it.runIf(!!available)(`matches the lab crops and JPEG sheets for ${page}`, async () => {
    const { pageData, segments, contact } = (await import(labUrl.href)) as {
      pageData: (name: string) => Promise<Page>;
      segments: (page: Page) => LabCrop[];
      contact: (crops: LabCrop[]) => Canvas;
    };
    const data = await pageData(page);
    if (!data.scan) throw new Error("No reference grid detected.");
    const lab = segments(data);
    const actual: Tile[] = [];
    for (const cell of data.scan.clueCells) {
      actual.push(...cellTiles(browserCanvas(data.source), data.scan, cell, actual.length + 1));
    }
    expect(actual).toHaveLength(lab.length);
    for (const [i, { id, cell, slot, count, crop }] of actual.entries()) {
      const ref = lab[i];
      expect([id, cell, slot, count]).toEqual([
        ref.id,
        ref.arrow.cell,
        Number(lab[i - 1]?.arrow.cell === ref.arrow.cell),
        1,
      ]);
      expect(crop.toDataURL() === ref.crop.toDataURL(), `tile #${id}`).toBe(true);
    }
    for (let i = 0; i < actual.length; i += 24) {
      const ref = contact(lab.slice(i, i + 24)).toDataURL("image/jpeg", 0.97);
      expect(tileSheet(actual.slice(i, i + 24)) === ref, `sheet at #${i + 1}`).toBe(true);
    }
    checkReleased(actual);
  });
}
