import { afterEach, beforeEach, it, expect, vi } from "vite-plus/test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { readFile } from "node:fs/promises";
import { readClueBatches, type CellReading } from "../src/lib/batches";
import { assemble, detail, importPuzzle, rereadClues } from "../src/lib/reader";
import { ScanAccessError, reviewLimit, validScanPart } from "../src/lib/scanQuota";
import type { ScanResult } from "../src/lib/scan";
import { sample } from "./fixtures/newspaper";

beforeEach(() => {
  vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
  vi.stubGlobal("createImageBitmap", async (file: File) =>
    Object.assign(await loadImage(Buffer.from(await file.arrayBuffer())), { close() {} }),
  );
});
afterEach(() => vi.unstubAllGlobals());

// Two answers in the last cell of the first sheet cross the batch boundary.
function setup(n: number, split = true) {
  const side = 80;
  const ctx = createCanvas(10 * side, 10 * side).getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 800, 800);
  const cells = Array.from({ length: n }, (_, i) => i);
  const scan: ScanResult = {
    rows: 10,
    cols: 10,
    clueCells: cells,
    blocks: [],
    confidence: 1,
    direction: "rtl",
    bounds: { x: 0, y: 0, width: 800, height: 800 },
    arrows: cells.map((cell) => ({ cell, start: cell - 1, dir: "left" })),
  };
  const cell = n >= 24 ? 23 : 0;
  scan.arrows!.push({ cell, start: cell + 10, dir: "down" });
  if (split) {
    ctx.fillStyle = "black";
    ctx.fillRect((cell % 10) * side, Math.floor(cell / 10) * side + 40, 80, 2);
  }
  return { scan, source: ctx.canvas as unknown as HTMLCanvasElement };
}
function row(id: number, ...clues: string[]): CellReading {
  return { id, clues: clues.length ? clues : ["Word " + id], uncertain: false };
}
function sheet(start: number, length = 24) {
  return {
    direction: "rtl" as const,
    cells: Array.from({ length }, (_, i) => row(start + i)).reverse(),
  };
}

it("limits concurrency to four, orders labels independently of completion and isolates a failed batch", async () => {
  const { source, scan } = setup(96);
  const deferred = Array.from({ length: 5 }, () =>
    Promise.withResolvers<ReturnType<typeof sheet>>(),
  );
  const read = vi.fn((_image: string, part: number, _parts: number) => deferred[part].promise);
  const result = readClueBatches(source, scan, read, () => {}, new AbortController().signal);
  expect(read).toHaveBeenCalledTimes(4);
  deferred[1].resolve(sheet(25));
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(5));
  deferred[4].resolve(sheet(97, 1));
  deferred[2].reject(new Error("One sheet failed"));
  deferred[3].resolve(sheet(73));
  const top = sheet(1);
  top.cells[0].uncertain = true;
  deferred[0].resolve(top);
  const { reading, notice } = await result;
  expect(read.mock.calls.map(([, part, parts]) => [part, parts])).toEqual([
    [0, 5],
    [1, 5],
    [2, 5],
    [3, 5],
    [4, 5],
  ]);
  expect(notice).toBe("One sheet failed");
  const clues = assemble(scan, reading, "arrowword").clues;
  expect(clues).toHaveLength(97);
  expect(clues[23]).toMatchObject({ cell: 23, text: "Word 24", dir: "left", uncertain: true });
  expect(clues[24]).toMatchObject({ cell: 23, text: "Word 25", dir: "down", uncertain: false });
  expect(clues.filter((c) => !c.text)).toHaveLength(24);
  expect(clues[48].text).toBe("");
  expect(clues[72].text).toBe("Word 73");
  expect(clues[96].text).toBe("Word 97");
});

it("leaves missing, duplicate and wrong-count labels for repair, without shifting a sibling", async () => {
  const { source, scan } = setup(5);
  const { reading } = await readClueBatches(
    source,
    scan,
    async () => ({
      direction: "rtl",
      cells: [row(99), row(2, "this _ _ thing"), row(3), row(3), row(4, "A", "B"), row(6)],
    }),
    () => {},
    new AbortController().signal,
  );
  const p = assemble(scan, reading, "arrowword");
  expect(p.clues.map((c) => c.text)).toEqual(["", "this __ thing", "", "", "", "Word 6"]);
  expect(p.clues.map((c) => c.uncertain)).toEqual([true, false, true, true, true, false]);
});
it("retains upper and lower labels when a divider cannot be isolated", async () => {
  const { source, scan } = setup(24, false);
  const read = vi.fn(async (_image: string, _part: number, _parts: number) => ({
    direction: "ltr" as const,
    cells: [row(2), row(24, "Upper", "Lower")],
  }));
  const { reading } = await readClueBatches(
    source,
    scan,
    read,
    () => {},
    new AbortController().signal,
  );
  const p = assemble(scan, reading, "arrowword");
  expect(read).toHaveBeenCalledExactlyOnceWith(expect.any(String), 0, 1);
  expect(p.direction).toBe("rtl");
  expect(p.clues.map((c) => c.text).slice(-2)).toEqual(["Upper", "Lower"]);
  expect(p.clues[1].text).toBe("Word 2");
  expect(p.clues.every((c) => c.uncertain)).toBe(true);
});
it("stops issuing further sheets when one request loses access", async () => {
  const { scan, source } = setup(96);
  const denied = new ScanAccessError(429, "Monthly limit");
  const pending = Promise.withResolvers<ReturnType<typeof sheet>>();
  const read = vi.fn(async (_image: string, part: number) => {
    if (part === 1) throw denied;
    return pending.promise;
  });
  await expect(
    readClueBatches(source, scan, read, () => {}, new AbortController().signal),
  ).rejects.toBe(denied);
  pending.resolve(sheet(1));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(read).toHaveBeenCalledTimes(4);
});
it("cancels the queue before sending any further batches", async () => {
  const { scan, source } = setup(96);
  const controller = new AbortController();
  const read = vi.fn(async () => sheet(1));
  const result = readClueBatches(source, scan, read, () => {}, controller.signal);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(read).toHaveBeenCalledTimes(4);
});
it("rereads the selected half and keeps its original arrow and all unrelated answers", async () => {
  const { source, scan } = setup(3);
  const puzzle = assemble(scan, { cells: [row(0, "A", "B"), row(1), row(2)] }, "arrowword");
  const fetch = vi.fn(async (_url: string, opts: RequestInit) => {
    const body = JSON.parse(opts.body as string);
    const jpeg = await loadImage(body.image);
    expect(jpeg.width).toBe(290);
    return Response.json({ direction: "rtl", cells: [row(1, "Bottom __")] });
  });
  vi.stubGlobal("fetch", fetch);
  const request = { owner: "owner", scanId: crypto.randomUUID(), nextReview: 0 };
  const draft = { puzzle, scan, original: source, notice: "", image: "", request };
  const { results } = await rereadClues(draft, [1], new AbortController().signal);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toMatchObject({
    scanId: request.scanId,
    owner: "owner",
    mode: "sheet",
    review: true,
    part: 0,
    parts: 1,
  });
  expect(results).toEqual([{ index: 1, clue: { ...puzzle.clues[1], text: "Bottom __" } }]);
  expect(puzzle.clues[1].text).toBe("B");
});
it("shares a bounded sequence of review slots across close-ups and reread sheets", async () => {
  const { source, scan } = setup(3);
  const puzzle = assemble(scan, { cells: [row(0, "A", "B"), row(1), row(2)] }, "arrowword");
  const request = { owner: "owner", scanId: crypto.randomUUID(), nextReview: reviewLimit - 2 };
  const draft = { puzzle, scan, original: source, notice: "", image: "", request };
  const fetch = vi.fn(async (_url: string, _opts: RequestInit) =>
    Response.json({ text: "A", direction: "rtl", cells: [row(1)] }),
  );
  vi.stubGlobal("fetch", fetch);
  const file = new File([new Uint8Array(createCanvas(50, 50).toBuffer("image/png"))], "clue.png");
  const signal = new AbortController().signal;
  await detail(file, draft, signal);
  await rereadClues(draft, [1], signal);
  await expect(rereadClues(draft, [2], signal)).rejects.toBeInstanceOf(ScanAccessError);
  const parts = fetch.mock.calls.map(([, opts]) => JSON.parse(opts.body as string));
  expect(parts.every(validScanPart)).toBe(true);
  expect(parts.map(({ mode, part, scanId, review }) => [mode, part, scanId, review])).toEqual([
    ["detail", reviewLimit - 2, request.scanId, true],
    ["sheet", reviewLimit - 1, request.scanId, true],
  ]);
});
it("returns all four throttled sheets to the review budget for a later retry", async () => {
  const { source, scan } = setup(95);
  const puzzle = assemble(scan, {}, "arrowword");
  const request = { owner: "owner", scanId: crypto.randomUUID(), nextReview: 0 };
  const draft = { puzzle, scan, original: source, notice: "", image: "", request };
  const signal = new AbortController().signal;
  const ids = puzzle.clues.map((_, i) => i);
  const parts: number[] = [];
  vi.stubGlobal("fetch", async (_url: string, opts: RequestInit) => {
    const i = parts.length;
    parts.push(JSON.parse(opts.body as string).part);
    if (i >= 4 && i < 8) return Response.json({ message: "Wait a minute" }, { status: 429 });
    return Response.json(sheet(1 + (i % 4) * 24));
  });
  await rereadClues(draft, ids, signal);
  expect((await rereadClues(draft, ids, signal)).notice).toBe("Wait a minute");
  expect((await rereadClues(draft, ids, signal)).notice).toBe("");
  await expect(rereadClues(draft, [0], signal)).rejects.toBeInstanceOf(ScanAccessError);
  expect(parts).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 4, 5, 6, 7]);
});
it("returns only unclaimed part numbers when parallel responses arrive out of order", async () => {
  const { source, scan } = setup(95);
  const puzzle = assemble(scan, {}, "arrowword");
  const request = { owner: "owner", scanId: crypto.randomUUID(), nextReview: reviewLimit - 4 };
  const draft = { puzzle, scan, original: source, notice: "", image: "", request };
  const signal = new AbortController().signal;
  const file = new File([new Uint8Array(createCanvas(50, 50).toBuffer("image/png"))], "clue.png");
  const delayed = Promise.withResolvers<Response>();
  const parts: number[] = [];
  vi.stubGlobal("fetch", async (_url: string, opts: RequestInit) => {
    const n = parts.push(JSON.parse(opts.body as string).part);
    if (n === 1) return Response.json({ message: "Billed" }, { status: 502 });
    if (n === 2) return delayed.promise;
    if (n === 3) throw new Error("Disconnected");
    if (n === 4) return Response.json(sheet(73));
    return Response.json({ text: "A" });
  });
  const result = rereadClues(
    draft,
    puzzle.clues.map((_, i) => i),
    signal,
  );
  expect(parts).toEqual([4, 5, 6, 7]);
  delayed.resolve(Response.json({ message: "Wait a minute" }, { status: 429 }));
  await result;
  await detail(file, draft, signal);
  await expect(detail(file, draft, signal)).rejects.toBeInstanceOf(ScanAccessError);
  expect(parts).toEqual([4, 5, 6, 7, 5]);
});
for (const [view, path] of [
  ["photo", process.env.REFERENCE_PRINT],
  ["screenshot", process.env.REFERENCE_SCREEN],
] as const) {
  it.runIf(!!path)(
    `maps all 96 paths on the ${view} using four mocked sheet requests`,
    async () => {
      const file = new File([new Uint8Array(await readFile(path!))], "page");
      let group = 0;
      const fetch = vi.fn(async (_url: string, opts: RequestInit) => {
        const cells = sample.clues
          .slice(group * 24, (group + 1) * 24)
          .map((c, i) => row(24 * group + i + 1, c.text));
        group++;
        expect(opts.cache).toBe("no-store");
        return Response.json({ direction: "rtl", cells: cells.reverse() });
      });
      vi.stubGlobal("fetch", fetch);
      const { puzzle, notice, request } = await importPuzzle(
        file,
        () => {},
        new AbortController().signal,
        "owner",
      );
      expect(fetch).toHaveBeenCalledTimes(4);
      const parts = fetch.mock.calls.map(([, opts]) => JSON.parse(opts.body as string));
      expect(parts.every(validScanPart)).toBe(true);
      for (const [i, part] of parts.entries()) {
        expect(part).toMatchObject({
          mode: "sheet",
          owner: "owner",
          scanId: request?.scanId,
          part: i,
          parts: 4,
        });
      }
      expect(notice).toBe("");
      expect(puzzle.clues).toEqual(sample.clues.map((c) => ({ ...c, uncertain: false })));
    },
  );
}
