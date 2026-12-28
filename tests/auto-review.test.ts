import { afterEach, expect, it, vi } from "vite-plus/test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import * as scanner from "../src/lib/scan";
import { batchSize } from "../src/lib/batches";
import { detail, importPuzzle } from "../src/lib/reader";
import { reviewLimit, type ScanPart } from "../src/lib/scanQuota";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Simulate the detected geometry while exercising the actual crop, batch,
// request and response paths on a synthetic canvas.
function prepare(count: number, respond: (request: ScanPart) => Response) {
  const canvas = createCanvas(800, 800);
  const file = new File([new Uint8Array(canvas.toBuffer("image/png"))], "page.png");
  vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
  vi.stubGlobal("createImageBitmap", async (blob: File) =>
    Object.assign(await loadImage(Buffer.from(await blob.arrayBuffer())), { close() {} }),
  );
  const clueCells = Array.from({ length: count }, (_, i) => i + 20 * Math.floor(i / 20));
  vi.spyOn(scanner, "scanImage").mockReturnValue({
    rows: 20,
    cols: 20,
    bounds: { x: 0, y: 0, width: 800, height: 800 },
    direction: "rtl",
    confidence: 1,
    blocks: [],
    clueCells,
    arrows: clueCells.map((cell) => ({ cell, start: cell + 20, dir: "down" })),
  });
  const calls: ScanPart[] = [];
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const request = JSON.parse(options.body as string);
    calls.push(request);
    return respond(request);
  });
  const status = vi.fn();
  const controller = new AbortController();
  const read = () => importPuzzle(file, status, controller.signal, "owner");
  return { read, calls, status, controller, file };
}

function cell(id: number, text: string, uncertain = false) {
  return { id, clues: [text], uncertain };
}

it("rereads only flagged or missing clues once, keeping both readings and every flag", async () => {
  const { read, calls, status } = prepare(5, ({ review }) =>
    Response.json({
      direction: "rtl",
      cells: review
        ? [cell(3, "הושלם"), cell(1, "נשאר"), cell(2, "מתוקן", true)]
        : [cell(1, "אחד"), cell(2, "נשאר", true), cell(3, "שלוש"), cell(4, "קודם", true)],
    }),
  );
  const draft = await read();
  expect(calls).toHaveLength(2);
  expect(calls[1]).toMatchObject({
    scanId: calls[0].scanId,
    owner: "owner",
    mode: "sheet",
    review: true,
    part: 0,
    parts: 1,
  });
  expect(draft.request?.nextReview).toBe(1);
  expect(status).toHaveBeenLastCalledWith("Rechecking 3 flagged clues…");
  expect(draft.puzzle.clues.map((c) => c.text)).toEqual(["אחד", "נשאר", "שלוש", "קודם", ""]);
  expect(draft.puzzle.clues.map((c) => c.uncertain)).toEqual([false, true, false, true, true]);
  expect(draft.autoReview).toEqual({
    indices: [1, 3, 4],
    alternatives: { 1: "נשאר", 3: "מתוקן", 4: "הושלם" },
  });
  expect(draft.puzzle).not.toHaveProperty("autoReview");
});

it("skips automatic requests for a clean scan or a completely unavailable reader", async () => {
  const { read, calls } = prepare(1, () =>
    calls.length === 1
      ? Response.json({ direction: "rtl", cells: [cell(1, "אחד")] })
      : Response.json({ message: "Wait a minute" }, { status: 429 }),
  );
  expect((await read()).autoReview).toBeUndefined();
  expect((await read()).notice).toBe("Wait a minute");
  expect(calls).toHaveLength(2);
  expect(calls.every((part) => !part.review)).toBe(true);
});

it.each([401, 409, 429, 502])("keeps the original draft on a reread error %i", async (status) => {
  const { read, calls, controller, file } = prepare(1, ({ review, mode }) => {
    if (mode === "detail") return Response.json({ text: "Closer" });
    return review
      ? Response.json({ message: "Unavailable" }, { status })
      : Response.json({ direction: "rtl", cells: [cell(1, "אחד", true)] });
  });
  const draft = await read();
  expect(draft.puzzle.clues[0]).toMatchObject({ text: "אחד", uncertain: true });
  expect(draft.autoReview).toEqual({ indices: [0], alternatives: {}, notice: "Unavailable" });
  expect(calls).toHaveLength(2);
  await detail(file, draft, controller.signal);
  expect(calls[2].part).toBe(status === 401 || status === 429 ? 0 : 1);
});

it("propagates cancellation during a reread instead of opening review", async () => {
  const { read, controller } = prepare(1, ({ review }) => {
    if (review) controller.abort();
    return Response.json({ direction: "rtl", cells: [cell(1, "אחד", true)] });
  });
  await expect(read()).rejects.toMatchObject({ name: "AbortError" });
});

it("keeps excess flags for a manual check without exceeding the review budget", async () => {
  const limit = batchSize * reviewLimit;
  const { read, calls } = prepare(limit + 1, ({ part }) =>
    Response.json({
      direction: "rtl",
      cells: Array.from({ length: batchSize }, (_, i) =>
        cell(part * batchSize + i + 1, "אחד", true),
      ),
    }),
  );
  const draft = await read();
  expect(calls.filter((c) => c.review)).toHaveLength(reviewLimit);
  expect(draft.autoReview?.indices).toHaveLength(limit + 1);
  expect(Object.keys(draft.autoReview!.alternatives)).toHaveLength(limit);
  expect(draft.autoReview?.notice).toBeTruthy();
  expect(draft.puzzle.clues[limit].uncertain).toBe(true);
});

const grid = { rows: 2, cols: 2, blocks: [], direction: "ltr" as const };

it("keeps duplicate printed numbers flagged even if the reread agrees with the first", async () => {
  const clue = { number: 1, dir: "right", text: "First", uncertain: false };
  const { read } = prepare(0, ({ review }) =>
    Response.json({
      direction: "ltr",
      clues: review ? [clue] : [clue, { ...clue, text: "Second" }],
    }),
  );
  vi.mocked(scanner.scanImage).mockReturnValue({
    ...grid,
    clueCells: [],
    confidence: 1,
    bounds: { x: 0, y: 0, width: 800, height: 800 },
  });
  const draft = await read();
  expect(draft.puzzle.clues[0]).toMatchObject({ text: "First", uncertain: true });
  expect(draft.autoReview?.alternatives[0]).toBe("First");
});

it.each(["crossword", "layout"])(
  "targets just the printed numbered positions in %s mode",
  async (mode) => {
    const numbered = (
      number: number,
      start: number,
      dir: string,
      text: string,
      uncertain = false,
    ) => ({
      ...(mode === "crossword" ? { number } : { cell: -1, start }),
      dir,
      text,
      uncertain,
    });
    const { read, calls } = prepare(0, ({ review }) =>
      Response.json({
        ...(mode === "layout" ? grid : { direction: "ltr" }),
        clues: review
          ? [
              numbered(3, 2, "right", "Was missing"),
              numbered(1, 0, "right", "Unrequested"),
              numbered(1, 0, "down", "Down __"),
              numbered(2, 1, "down", "Duplicate A"),
              numbered(2, 1, "down", "Duplicate B"),
            ]
          : [
              numbered(1, 0, "right", "Clean"),
              numbered(1, 0, "down", "First", true),
              numbered(2, 1, "down", "Second", true),
            ],
      }),
    );
    vi.mocked(scanner.scanImage).mockReturnValue(
      mode === "layout"
        ? null
        : {
            ...grid,
            clueCells: [],
            confidence: 1,
            bounds: { x: 0, y: 0, width: 800, height: 800 },
          },
    );
    const draft = await read();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({
      image: draft.image,
      scanId: calls[0].scanId,
      mode,
      review: true,
      part: 0,
      parts: 1,
      targets: [
        { index: mode === "layout" ? 0 : 1, dir: "down" },
        { index: mode === "layout" ? 1 : 2, dir: "down" },
        { index: mode === "layout" ? 2 : 3, dir: "right" },
      ],
    });
    expect(draft.puzzle.clues.map((c) => c.text)).toEqual(["Clean", "First", "Second", ""]);
    expect(draft.autoReview?.indices).toEqual([1, 2, 3]);
    expect(draft.autoReview?.alternatives).toEqual({ 1: "Down __", 3: "Was missing" });
    expect(draft.autoReview?.notice).toBeTruthy();
  },
);

it("checks fallback clue cells, directions, unique targets and starting squares", async () => {
  const { read, calls } = prepare(0, ({ review }) =>
    Response.json({
      ...grid,
      rows: 4,
      cols: 4,
      clues: review
        ? [
            { cell: 2, start: 6, dir: "down", text: "New" },
            { cell: 2, start: 6, dir: "right", text: "Incorrect start" },
          ]
        : [
            { cell: 0, start: 1, dir: "down", text: "Same direction", uncertain: true },
            { cell: 0, start: 4, dir: "down", text: "Already clear" },
            { cell: 2, start: 3, dir: "right", text: "Across", uncertain: true },
            { cell: 2, start: 6, dir: "down", text: "Original", uncertain: true },
          ],
    }),
  );
  vi.mocked(scanner.scanImage).mockReturnValue(null);
  const draft = await read();
  expect(calls[1]).toMatchObject({
    mode: "layout",
    targets: [
      { index: 2, dir: "right" },
      { index: 2, dir: "down" },
    ],
  });
  expect(draft.autoReview?.indices).toEqual([0, 2, 3]);
  expect(draft.autoReview?.alternatives).toEqual({ 3: "New" });
  expect(draft.puzzle.clues[3].text).toBe("Original");
});

it.each([{ rows: 3 }, { blocks: [3] }, { direction: "rtl" }])(
  "rejects layout drift %j",
  async (change) => {
    const { read } = prepare(0, ({ review }) =>
      Response.json({
        ...grid,
        ...(review ? change : {}),
        clues: [
          {
            cell: 0,
            start: 1,
            dir: "right",
            text: review ? "Changed" : "Original",
            uncertain: true,
          },
        ],
      }),
    );
    vi.mocked(scanner.scanImage).mockReturnValue(null);
    const draft = await read();
    expect(draft.puzzle).toMatchObject(grid);
    expect(draft.autoReview?.alternatives).toEqual({});
    expect(draft.autoReview?.notice).toContain("different grid");
  },
);

it("never resends an unreadable numbered page", async () => {
  const { read, calls } = prepare(0, () => Response.json({ ...grid, clues: [] }));
  vi.mocked(scanner.scanImage).mockReturnValue(null);
  const draft = await read();
  expect(calls).toHaveLength(1);
  expect(draft.puzzle.clues.every((c) => c.uncertain)).toBe(true);
  expect(draft.autoReview).toBeUndefined();
});
