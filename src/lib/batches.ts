import { cellTiles, planCellTiles, tileSheet, type Tile } from "./tiles";
import type { ScanResult } from "./scan";
import { ScanAccessError } from "./scanQuota";

export type CellReading = {
  id: number;
  clues: string[];
  uncertain: boolean;
  // A split cell can have two independent, differently confident results.
  uncertainSlots?: boolean[];
};

type SheetReading = {
  direction?: ScanResult["direction"];
  cells?: CellReading[];
};

type Label = Omit<Tile, "crop">;

type Selection = ReadonlyMap<number, ReadonlySet<number>>;

export const batchSize = 24;
const concurrency = 4;

// Build one sheet at a time. Discard pixel buffers before waiting on network
// requests so large puzzles don't keep every enlarged clue alive on mobile.
function* sheets(
  source: HTMLCanvasElement,
  scan: ScanResult,
  plans: ReturnType<typeof planCellTiles>[],
) {
  let nextId = 1;
  let tiles: Tile[] = [];
  function pack() {
    try {
      const image = tileSheet(tiles);
      const labels: Label[] = tiles.map(({ id, cell, slot, count }) => ({ id, cell, slot, count }));
      return { image, labels };
    } finally {
      for (const { crop } of tiles) crop.width = crop.height = 1;
      tiles = [];
    }
  }
  for (const plan of plans) {
    for (const tile of cellTiles(source, scan, plan.cell, nextId, plan)) {
      nextId++;
      tiles.push(tile);
      if (tiles.length === batchSize) yield pack();
    }
  }
  if (tiles.length) yield pack();
}

export async function readClueBatches(
  source: HTMLCanvasElement,
  scan: ScanResult,
  readSheet: (image: string, part: number, parts: number) => Promise<SheetReading>,
  status: (text: string) => void,
  signal: AbortSignal,
  selected?: Selection,
) {
  signal.throwIfAborted();
  // Decide where dividers really occur before sending the first sheet. Keep
  // only geometry here so the generator still allocates crops on demand.
  const plans = scan.clueCells
    .filter((cell) => !selected || selected.has(cell))
    .map((cell) => planCellTiles(source, scan, cell, selected?.get(cell)));
  const queue = sheets(source, scan, plans);
  const parts = Math.ceil(plans.reduce((sum, plan) => sum + plan.ranges.length, 0) / batchSize);
  let part = 0;
  let blocked = false;
  const cells = new Map<number, Required<CellReading>>();
  const total = plans.reduce((sum, plan) => sum + plan.ranges.length * plan.count, 0);
  let completed = 0;
  let notice = "";
  let rtl = 0,
    ltr = 0;
  // Each label belongs to just one request. Never fill a missing slot from
  // another sheet, or use response order as a substitute for an ID.
  function merge(labels: Label[], result: SheetReading) {
    const rows = Array.isArray(result.cells) ? result.cells : [];
    const mismatch = result.direction !== scan.direction;
    if (result.direction === "rtl") rtl += labels.length;
    if (result.direction === "ltr") ltr += labels.length;
    for (const { id, cell, slot, count } of labels) {
      const matches = rows.filter((row) => row?.id === id);
      const row = matches[0];
      if (matches.length !== 1 || !Array.isArray(row.clues) || row.clues.length !== count) continue;
      let entry = cells.get(cell);
      if (!entry) {
        entry = { id: cell, clues: [], uncertain: false, uncertainSlots: [] };
        cells.set(cell, entry);
      }
      for (let i = 0; i < count; i++) {
        const text = row.clues[i];
        entry.clues[slot + i] = typeof text === "string" && text.length <= 500 ? text : "";
        entry.uncertainSlots[slot + i] = row.uncertain !== false || mismatch || count > 1;
      }
    }
  }
  async function worker() {
    while (!blocked) {
      signal.throwIfAborted();
      const item = queue.next();
      if (item.done) return;
      const { labels, image } = item.value;
      try {
        const result = await readSheet(image, part++, parts);
        if (blocked) return;
        signal.throwIfAborted();
        merge(labels, result);
      } catch (e) {
        signal.throwIfAborted();
        if (e instanceof ScanAccessError) {
          blocked = true;
          throw e;
        }
        if (blocked) return;
        notice ||= (e as Error).message;
      }
      completed += labels.reduce((sum, t) => sum + t.count, 0);
      if (completed < total) status(`Reading clues… ${completed} of ${total} processed`);
    }
  }
  status(`Reading ${total} ${total === 1 ? "clue" : "clues"}…`);
  await Promise.all(Array.from({ length: concurrency }, worker));
  signal.throwIfAborted();
  // Preserve the physical direction when arrows are visible. A page with
  // only vertical paths needs the detected script to set keyboard direction.
  const horizontal = scan.arrows?.some((a) => a.dir === "left" || a.dir === "right");
  const direction = horizontal || rtl === ltr ? scan.direction : rtl > ltr ? "rtl" : "ltr";
  return { reading: { cells: [...cells.values()], direction }, notice };
}
