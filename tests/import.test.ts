import { afterEach, expect, it, vi } from "vite-plus/test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { assemble, detail, importPuzzle } from "../src/lib/reader";
import { ScanAccessError, validScanPart } from "../src/lib/scanQuota";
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
  const read = () => importPuzzle(file, () => {}, new AbortController().signal, "owner");
  const first = await read();
  const second = await read();
  expect(first.puzzle.clues[0].text).toBe("Scan 1");
  expect(second.puzzle.clues[0].text).toBe("Scan 2");
  expect(fetch).toHaveBeenCalledTimes(2);
  const calls = fetch.mock.calls.map(([, opts]) => JSON.parse(opts.body as string));
  expect(calls.every(validScanPart)).toBe(true);
  expect(calls[0]).toMatchObject({
    scanId: first.request?.scanId,
    owner: "owner",
    mode: "layout",
    part: 0,
    parts: 1,
  });
  expect(calls[1].scanId).not.toBe(calls[0].scanId);
  expect(first.puzzle).not.toHaveProperty("request");
});

it("rejects a signed-out upload before decoding or sending an image", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const result = importPuzzle(new File([], "a.png"), () => {}, new AbortController().signal, "");
  await expect(result).rejects.toMatchObject({ status: 401 });
  expect(fetch).not.toHaveBeenCalled();
});

it.each([401, 409, 429])("never opens a manual draft on scan access error %i", async (status) => {
  const usage = status === 429 ? { used: 20, limit: 20, resetAt: 1234 } : undefined;
  vi.stubGlobal("fetch", async () => Response.json({ message: "Unavailable", usage }, { status }));
  const result = importPuzzle(mockPhoto(), () => {}, new AbortController().signal, "owner");
  await expect(result).rejects.toBeInstanceOf(ScanAccessError);
  await expect(result).rejects.toMatchObject({ status, usage });
});

it.each([200, 502, 429])(
  "reports billed scan usage and preserves repair on reader status %i",
  async (status) => {
    const usage = vi.fn();
    const headers =
      status === 429
        ? undefined
        : { "x-scans-used": "4", "x-scans-limit": "20", "x-scans-reset": "1000" };
    vi.stubGlobal("fetch", async () =>
      Response.json({ message: "Please try again." }, { status, headers }),
    );
    const draft = await importPuzzle(
      mockPhoto(),
      () => {},
      new AbortController().signal,
      "owner",
      usage,
    );
    expect(draft.needsGrid).toBe(true);
    if (status === 429) expect(usage).not.toHaveBeenCalled();
    else expect(usage).toHaveBeenCalledWith({ used: 4, limit: 20, resetAt: 1000 });
  },
);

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

it("requires review for unresolved hyphens without guessing", () => {
  const draft = assemble(scan, reading(["פר- חים", "בית-\nספר"]), "arrowword");
  expect(draft.clues.map((c) => c.text)).toEqual(["פר- חים", "בית-ספר"]);
  expect(inspect(draft)).toMatchObject({ ready: false, pending: [true, true] });
  expect(roomPuzzle(draft)).toBeNull();
  draft.clues.forEach((c) => (c.uncertain = false));
  expect(roomPuzzle(draft)?.clues[0].text).toBe("פר- חים");
});

it("retains the reader's uncertainty on a close-up even with no visible space", async () => {
  const clue = { text: "דו-משמעי", uncertain: true };
  const file = mockPhoto();
  vi.stubGlobal("fetch", async () => Response.json({}));
  const signal = new AbortController().signal;
  const draft = await importPuzzle(file, () => {}, signal, "owner");
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json(clue));
  vi.stubGlobal("fetch", fetch);
  expect(await detail(file, draft, signal)).toEqual(clue);
  expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toMatchObject({
    owner: "owner",
    scanId: draft.request?.scanId,
    mode: "detail",
    review: true,
    part: 0,
    parts: 1,
  });
});

it("reuses a throttled close-up slot but never one with quota or ambiguous status", async () => {
  const file = mockPhoto();
  const signal = new AbortController().signal;
  vi.stubGlobal("fetch", async () => Response.json({}));
  const draft = await importPuzzle(file, () => {}, signal, "owner");
  const parts: number[] = [];
  const usage = { used: 20, limit: 20, resetAt: 1234 };
  vi.stubGlobal("fetch", async (_url: string, opts: RequestInit) => {
    const n = parts.push(JSON.parse(opts.body as string).part);
    if (n === 1) return Response.json({ message: "Wait a minute" }, { status: 429 });
    if (n === 2) return Response.json({ message: "Monthly limit", usage }, { status: 429 });
    if (n === 3) return new Response("", { status: 429 });
    return Response.json({ text: "A" });
  });
  await expect(detail(file, draft, signal)).rejects.toThrow("Wait a minute");
  await expect(detail(file, draft, signal)).rejects.toMatchObject({ status: 429, usage });
  await expect(detail(file, draft, signal)).rejects.toThrow("Reading failed");
  await detail(file, draft, signal);
  expect(parts).toEqual([0, 0, 1, 2]);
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
  expect(inspect(puzzle).ready).toBe(false);
  expect(roomPuzzle(puzzle)).toBeNull();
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
