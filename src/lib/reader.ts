import { scanImage, type ScanResult } from "./scan";
import { readClueBatches, type CellReading } from "./batches";
import { crossword, directions, step, type Puzzle, type Clue, type Direction } from "./puzzle";
import { normalizeBlanks } from "./blanks";
import { reviewLimit, ScanAccessError, type ScanPart, type ScanUsage } from "./scanQuota";

export type Draft = {
  puzzle: Puzzle;
  image: string;
  scan: ScanResult | null;
  notice: string;
  needsGrid?: boolean;
  original?: HTMLCanvasElement;
  // Kept only while reviewing this upload. Never part of the shared puzzle.
  request?: { scanId: string; owner: string; nextReview: number; unclaimed?: number[] };
};
export async function photo(file: File) {
  if (file.size > 30 * 1024 * 1024) throw new Error("Choose a photo under 30 MB.");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Choose a readable JPEG, PNG or WebP image.");
  });
  const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

type Reading = {
  direction?: "rtl" | "ltr";
  cells?: CellReading[];
  clues?: Clue[];
  rows?: number;
  cols?: number;
  blocks?: number[];
  text?: string;
  uncertain?: boolean;
};

async function read(
  request: ScanPart,
  image: string,
  signal: AbortSignal,
  {
    onUsage,
    onUnclaimed,
  }: {
    onUsage?: (usage: ScanUsage) => void;
    onUnclaimed?: () => void;
  } = {},
): Promise<Reading> {
  const res = await fetch("/api/read", {
    method: "POST",
    cache: "no-store",
    body: JSON.stringify({ ...request, image }),
    headers: { "Content-Type": "application/json" },
    signal,
  });
  signal.throwIfAborted();
  if ((res.ok || res.status === 502) && onUsage && res.headers.has("x-scans-used")) {
    const used = Number(res.headers.get("x-scans-used"));
    const limit = Number(res.headers.get("x-scans-limit"));
    const resetAt = Number(res.headers.get("x-scans-reset"));
    if (
      Number.isInteger(used) &&
      used >= 0 &&
      Number.isInteger(limit) &&
      limit > 0 &&
      Number.isSafeInteger(resetAt) &&
      resetAt > 0
    )
      onUsage({ used, limit, resetAt });
  }
  const value = (await res.json().catch(() => null)) as
    | (Reading & { message?: string; usage?: ScanUsage })
    | null;
  if (!res.ok || !value) {
    const message =
      value?.message || "Reading failed. Try a clearer photo or type the missing clues.";
    // Only explicit pre-claim rejections can release a slot. A lost response,
    // expired/duplicate part or provider failure may already have consumed it.
    if (
      value?.message &&
      !value.usage &&
      !res.headers.has("x-scans-used") &&
      [400, 401, 403, 413, 429].includes(res.status)
    )
      onUnclaimed?.();
    if (res.status === 401 || res.status === 409 || (res.status === 429 && value?.usage))
      throw new ScanAccessError(res.status, message, value?.usage);
    throw new Error(message);
  }
  return value;
}

function readReview(
  draft: Draft,
  mode: "sheet" | "detail",
  image: string,
  signal: AbortSignal,
  remaining = 1,
) {
  const request = draft.request;
  if (!request) throw new ScanAccessError(409, "No active scan. Enter this clue by hand.");
  const available = reviewLimit - request.nextReview + (request.unclaimed?.length ?? 0);
  if (remaining > available)
    throw new ScanAccessError(
      409,
      !available
        ? "You’ve used all the rereads for this scan. Enter the remaining clues by hand."
        : "There aren’t enough rereads left for all these clues. Try a close-up of one clue.",
    );
  const { owner, scanId } = request;
  // Each in-flight sheet needs a distinct number, even if its siblings finish
  // out of order. Return only the specific number the server declined.
  const part = request.unclaimed?.shift() ?? request.nextReview++;
  return read({ owner, scanId, mode, review: true, part, parts: 1 }, image, signal, {
    onUnclaimed: () => (request.unclaimed ??= []).push(part),
  });
}

export async function detail(file: File, draft: Draft, signal: AbortSignal) {
  const image = (await photo(file)).toDataURL("image/jpeg", 0.92);
  signal.throwIfAborted();
  const result = await readReview(draft, "detail", image, signal);
  const clue = readClue(result.text, result.uncertain);
  if (!clue.text) throw new Error("Please try a closer photo of just this clue or type it in.");
  return clue;
}

function readClue(raw: unknown, uncertain = false) {
  if (typeof raw !== "string") return { text: "", uncertain: true };
  // Only the vision reader sees the physical line ends. A soft hyphen explicitly
  // marks a word break. A surviving ordinary hyphen could be real wordplay.
  const ambiguous = /[א-ת]\p{M}*[-‐]\s+[א-ת]/u.test(raw);
  const text = normalizeBlanks(raw.trim())
    .replace(/([א-ת]\p{M}*)\u00ad\s*(?=[א-ת])/gu, "$1")
    .replace(/([א-ת]\p{M}*[-‐‑־])[ \t]*[\r\n]+\s*(?=[א-ת])/gu, "$1")
    .replace(/[ \t]*[\r\n]+[ \t]*/g, " ")
    .slice(0, 500);
  return { text, uncertain: !text || uncertain || ambiguous };
}

export function assemble(scan: ScanResult, reading: Reading, kind: Puzzle["kind"]): Puzzle {
  const { rows, cols, blocks } = scan;
  const direction =
    reading.direction === "rtl" || reading.direction === "ltr" ? reading.direction : scan.direction;
  const p: Puzzle = {
    title: kind === "arrowword" ? "New arrowword" : "New crossword",
    direction,
    rows,
    cols,
    kind,
    blocks,
    clues: [],
  };
  const across = direction === "rtl" ? "left" : "right";
  if (kind === "crossword") {
    const generated = crossword(p);
    for (const clue of generated.clues) {
      const found = reading.clues?.find(
        (c) => c.dir === clue.dir && (c.number === clue.number || c.start === clue.start),
      );
      Object.assign(clue, readClue(found?.text, found?.uncertain));
    }
    return generated;
  }
  const occupied = new Set([...blocks, ...scan.clueCells]);
  for (const cell of scan.clueCells) {
    const hit = reading.cells?.find((item) => item.id === cell);
    const texts = Array.isArray(hit?.clues) ? hit.clues : [];
    const arrows = scan.arrows?.filter((a) => a.cell === cell) ?? [];
    const options: Direction[] = [
      across,
      "down",
      ...directions.filter((d) => d !== across && d !== "down"),
    ];
    const sides = options.filter((d) => step(p, cell, d) >= 0 && !occupied.has(step(p, cell, d)));
    for (let i = 0; i < Math.min(2, Math.max(1, texts.length, arrows.length)); i++) {
      const arrow = arrows[i];
      const dir = arrow?.dir ?? sides[i] ?? sides[0] ?? across;
      const printed = readClue(texts[i]);
      p.clues.push({
        cell,
        start: arrow?.start ?? step(p, cell, dir),
        dir,
        text: printed.text,
        uncertain:
          !!hit?.uncertain ||
          !!hit?.uncertainSlots?.[i] ||
          printed.uncertain ||
          !arrow ||
          (!hit?.uncertainSlots && arrows.length !== texts.length) ||
          arrows.length > 2,
      });
    }
  }
  return p;
}

function fromLayout(data: Reading): Puzzle | null {
  const rows = Number(data.rows),
    cols = Number(data.cols);
  if (![rows, cols].every((n) => Number.isInteger(n) && n >= 2 && n <= 40)) return null;
  const inside = (x: number) => Number.isInteger(x) && x >= 0 && x < rows * cols;
  const blocks = Array.isArray(data.blocks) ? data.blocks.filter(inside) : [];
  const clues = (Array.isArray(data.clues) ? data.clues : [])
    .filter(
      (c) =>
        c.cell !== null && inside(c.cell) && !blocks.includes(c.cell) && directions.includes(c.dir),
    )
    .map((c) => ({
      cell: c.cell,
      start: inside(c.start) ? c.start : -1,
      dir: c.dir,
      ...readClue(c.text, c.uncertain),
    }));
  const direction = data.direction === "rtl" ? "rtl" : "ltr";
  if (!clues.length)
    return assemble(
      {
        rows,
        cols,
        blocks,
        direction,
        confidence: 0,
        clueCells: [],
        bounds: { x: 0, y: 0, width: 0, height: 0 },
      },
      data,
      "crossword",
    );
  return { rows, cols, title: "New arrowword", kind: "arrowword", blocks, clues, direction };
}

export function manualDraft(
  source: HTMLCanvasElement,
  failure = "",
  image = source.toDataURL("image/jpeg", 0.9),
): Draft {
  return {
    puzzle: crossword({
      kind: "crossword",
      title: "New crossword",
      rows: 7,
      cols: 7,
      direction: "ltr",
      blocks: [],
      clues: [],
    }),
    image,
    original: source,
    scan: null,
    needsGrid: true,
    notice:
      (failure || "We couldn’t find the grid.") +
      " Retake the whole page or set the grid size and type from your photo.",
  };
}

export async function importPuzzle(
  file: File,
  status: (text: string) => void,
  signal: AbortSignal,
  owner: string,
  onUsage?: (usage: ScanUsage) => void,
): Promise<Draft> {
  if (!owner) throw new ScanAccessError(401, "Sign in to scan a puzzle.");
  status("Finding grid lines and arrows…");
  const source = await photo(file);
  signal.throwIfAborted();
  const image = source.toDataURL("image/jpeg", 0.9);
  const scan = scanImage(source.getContext("2d")!.getImageData(0, 0, source.width, source.height));
  const upload = { scanId: crypto.randomUUID(), owner };
  const request = { ...upload, nextReview: 0 };
  function initial(mode: "layout" | "crossword" | "sheet", jpeg: string, part = 0, parts = 1) {
    return read({ ...upload, mode, part, parts }, jpeg, signal, { onUsage });
  }
  if (!scan || scan.rows > 40 || scan.cols > 40) {
    status("Looking for the puzzle in the photo…");
    let result: Puzzle | undefined | null;
    let failure = "";
    try {
      result = fromLayout(await initial("layout", image));
    } catch (e) {
      if (signal.aborted || e instanceof ScanAccessError) throw e;
      failure = (e as Error).message;
    }
    signal.throwIfAborted();
    if (!result) {
      return { ...manualDraft(source, failure, image), request };
    }
    return {
      puzzle: result,
      request,
      image,
      original: source,
      scan: null,
      notice:
        "Grid lines were unclear. Check the dimensions and clue positions, or retake the whole puzzle.",
    };
  }
  const kind =
    scan.clueCells.length && (scan.arrows?.length || scan.clueCells.length > scan.blocks.length)
      ? "arrowword"
      : "crossword";
  let notice =
    scan.confidence < 0.65
      ? "Some lines were faint. Check the size or upload a clearer photo."
      : "";
  let reading: Reading = {};
  try {
    if (kind === "arrowword") {
      const result = await readClueBatches(
        source,
        scan,
        (jpeg, part, parts) => initial("sheet", jpeg, part, parts),
        status,
        signal,
      );
      reading = result.reading;
      notice = result.notice || notice;
    } else {
      status("Reading numbered clues…");
      reading = await initial("crossword", image);
    }
  } catch (e) {
    signal.throwIfAborted();
    if (e instanceof ScanAccessError) throw e;
    notice = (e as Error).message;
  }
  signal.throwIfAborted();
  return { puzzle: assemble(scan, reading, kind), scan, image, notice, original: source, request };
}

// Retry only the original printed slots chosen in review. The caller only
// applies their text, never a new layout or an unselected half of a cell.
export async function rereadClues(draft: Draft, ids: number[], signal: AbortSignal) {
  const { scan, original, puzzle } = draft;
  if (!scan || !original || puzzle.kind !== "arrowword")
    throw new Error("This scan has no clue crops.");
  const selected = new Map<number, Set<number>>();
  for (const index of ids) {
    const cell = puzzle.clues[index].cell;
    if (cell === null) continue;
    const slot = puzzle.clues[index - 1]?.cell === cell ? 1 : 0;
    const slots = selected.get(cell) ?? new Set<number>();
    slots.add(slot);
    selected.set(cell, slots);
  }
  const { reading, notice } = await readClueBatches(
    original,
    scan,
    (jpeg, part, parts) => readReview(draft, "sheet", jpeg, signal, parts - part),
    () => {},
    signal,
    selected,
  );
  const fresh = assemble(scan, reading, "arrowword");
  return { notice, results: ids.map((i) => ({ index: i, clue: fresh.clues[i] })) };
}
