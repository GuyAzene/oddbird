import { cellBounds, type Bounds, type ScanResult } from "./scan";
import { dividerRow } from "./sheet";

export type Tile = {
  id: number;
  cell: number;
  slot: number;
  count: number;
  crop: HTMLCanvasElement;
};

const width = 288;
const inset = Math.round(width * 0.032);
const gap = Math.round(width * 0.018);

function canvas(w: number, h: number) {
  const element = document.createElement("canvas");
  element.width = w;
  element.height = h;
  return element;
}

// Release temporary backing stores immediately, especially on mobile Safari.
function release(element: HTMLCanvasElement) {
  element.width = element.height = 1;
}

function separator(source: HTMLCanvasElement, box: Bounds) {
  const detector = canvas(202, 204);
  try {
    const ctx = detector.getContext("2d")!;
    ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, 202, 204);
    return dividerRow(ctx.getImageData(0, 0, 202, 204));
  } finally {
    release(detector);
  }
}

// Estimate paper and ink in the green channel independently for each clue.
function normalize(ctx: CanvasRenderingContext2D) {
  const patch = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  const bytes = patch.data;
  const histogram = new Uint32Array(256);
  for (let i = 1; i < bytes.length; i += 4) histogram[bytes[i]]++;
  function level(fraction: number) {
    let remaining = (fraction * bytes.length) / 4;
    for (let shade = 0; shade < 256; shade++) {
      remaining -= histogram[shade];
      if (remaining <= 0) return shade;
    }
    return 255;
  }
  const paper = level(0.9);
  const gain = Math.min(3.2, 235 / Math.max(1, paper - level(0.025)));
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = bytes[i + 1] = bytes[i + 2] = (bytes[i + 1] - paper) * gain + 253;
  }
  ctx.putImageData(patch, 0, 0);
}

// Slots follow the physical top-to-bottom order of the definitions. Leave a
// two-arrow cell intact if its divider is unclear, including the outer edges.
export function planCellTiles(
  source: HTMLCanvasElement,
  scan: ScanResult,
  cell: number,
  slots?: ReadonlySet<number>,
) {
  const box = cellBounds(scan, cell);
  const height = Math.round((width * box.height) / box.width);
  const arrows = scan.arrows?.filter((a) => a.cell === cell).length ?? 0;
  const line = arrows === 2 ? separator(source, box) : null;
  const split = line === null ? 0 : Math.round((line * height) / 204);
  const canSplit = split > inset + gap && split < height - inset - gap;
  const count = arrows >= 2 && !canSplit ? 2 : 1;
  const margin = count === 2 ? 0 : inset;
  const halves = canSplit
    ? [
        [margin, split - gap],
        [split + gap, height - margin],
      ]
    : [[margin, height - margin]];

  const ranges = halves
    .map(([start, end], slot) => ({ start, end, slot }))
    .filter(({ slot }) => !slots || count > 1 || slots.has(slot));
  return { cell, box, height, margin, count, ranges };
}

export function cellTiles(
  source: HTMLCanvasElement,
  scan: ScanResult,
  cell: number,
  firstId: number,
  plan = planCellTiles(source, scan, cell),
): Tile[] {
  const { box, height, margin, count, ranges } = plan;
  const scaled = canvas(width, height);
  const tiles: Tile[] = [];
  try {
    const ctx = scaled.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, width, height);
    for (const { start, end, slot } of ranges) {
      const crop = canvas(width - margin * 2, end - start);
      tiles.push({ id: firstId + tiles.length, cell, slot, count, crop });
      const target = crop.getContext("2d")!;
      target.drawImage(scaled, -margin, -start);
      normalize(target);
    }
    return tiles;
  } catch (error) {
    for (const { crop } of tiles) release(crop);
    throw error;
  } finally {
    release(scaled);
  }
}

export function tileSheet(tiles: Tile[]): string {
  if (!tiles.length) throw new Error("Cannot build a sheet without clues.");
  const columns = Math.min(4, tiles.length);
  const stride = Math.max(...tiles.map(({ crop }) => crop.width)) + 20;
  const rows = Array.from({ length: Math.ceil(tiles.length / columns) }, (_, i) =>
    tiles.slice(i * columns, i * columns + columns),
  );
  const heights = rows.map((row) => Math.max(...row.map(({ crop }) => crop.height)) + 47);
  const board = canvas(
    columns * stride,
    heights.reduce((sum, h) => sum + h, 0),
  );
  try {
    const ctx = board.getContext("2d")!;
    ctx.fillStyle = "#eef1f4";
    ctx.fillRect(0, 0, board.width, board.height);
    let y = 0;
    for (const [r, row] of rows.entries()) {
      for (const [col, { id, count, crop }] of row.entries()) {
        const x = col * stride;
        ctx.fillStyle = "#fff";
        ctx.fillRect(x + 3, y + 3, stride - 6, heights[r] - 6);
        ctx.fillStyle = "#0753ac";
        ctx.font = "bold 23px sans-serif";
        ctx.fillText(`#${id}  x${count}`, x + 10, y + 27);
        ctx.drawImage(crop, x + 10, y + 34);
      }
      y += heights[r];
    }
    return board.toDataURL("image/jpeg", 0.97);
  } finally {
    release(board);
  }
}
