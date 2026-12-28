import { loadImage, createCanvas } from "@napi-rs/canvas";
import { readFile } from "node:fs/promises";
import { scanImage, cellBounds } from "../../src/lib/scan.ts";
import { dividerRow } from "../../src/lib/sheet.ts";
export async function pageData(page, limit = 2200) {
  const path = {
    phone: process.env.REFERENCE_PRINT,
    screen: process.env.REFERENCE_SCREEN,
    english: process.env.REFERENCE_ENGLISH,
  }[page];
  if (!path)
    throw Error("Set REFERENCE_PRINT, REFERENCE_SCREEN or REFERENCE_ENGLISH for the chosen input.");
  // A URL passed to loadImage would silently fetch a remote resource.
  const img = await loadImage(await readFile(path));
  const scale = Math.min(1, limit / Math.max(img.width, img.height));
  const source = createCanvas(Math.round(img.width * scale), Math.round(img.height * scale));
  const ctx = source.getContext("2d");
  ctx.drawImage(img, 0, 0, source.width, source.height);
  const scan = scanImage(ctx.getImageData(0, 0, source.width, source.height));
  return { source, scan };
}
// Each crop is keyed by the detected arrow, independent of the evaluation labels.
export function segments({ source, scan }, width = 288, inset = 0.032) {
  const output = [];
  for (const cell of scan.clueCells) {
    const box = cellBounds(scan, cell);
    const arrows = scan.arrows.filter((a) => a.cell === cell);
    const tile = createCanvas(width, Math.round((width * box.height) / box.width));
    const ctx = tile.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, width, tile.height);
    let split = null;
    if (arrows.length === 2) {
      const detector = createCanvas(202, 204).getContext("2d");
      detector.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, 202, 204);
      const line = dividerRow(detector.getImageData(0, 0, 202, 204));
      if (line !== null) split = Math.round((line * tile.height) / 204);
    }
    if (!arrows.length || arrows.length > 2 || (arrows.length === 2 && split === null))
      throw Error("Indeterminate split or arrow at " + cell);
    const margin = Math.round(width * inset);
    const top = margin,
      bottom = tile.height - margin;
    const ranges = split
      ? [
          [top, split - Math.round(width * 0.018)],
          [split + Math.round(width * 0.018), bottom],
        ]
      : [[top, bottom]];
    ranges.forEach(([start, end], idx) => {
      const crop = createCanvas(width - margin * 2, end - start);
      const pc = crop.getContext("2d");
      pc.drawImage(tile, -margin, -start);
      const patch = pc.getImageData(0, 0, crop.width, crop.height);
      const bytes = patch.data;
      const h = new Uint32Array(256);
      for (let j = 0; j < bytes.length; j += 4) h[bytes[j + 1]]++;
      const pct = (p) => {
        let t = (p * bytes.length) / 4;
        for (let g = 0; g < 256; g++) {
          t -= h[g];
          if (t <= 0) return g;
        }
        return 255;
      };
      const floor = pct(0.025),
        paper = pct(0.9),
        gain = Math.min(3.2, 235 / Math.max(1, paper - floor));
      for (let j = 0; j < bytes.length; j += 4)
        bytes[j] = bytes[j + 1] = bytes[j + 2] = (bytes[j + 1] - paper) * gain + 253;
      pc.putImageData(patch, 0, 0);
      output.push({ id: output.length + 1, arrow: arrows[idx], crop });
    });
  }
  return output;
}

export function contact(items, ncols = 4) {
  const columns = Math.min(items.length, ncols),
    w = items[0].crop.width + 20;
  const rows = Array.from({ length: Math.ceil(items.length / columns) }, (_, i) =>
    items.slice(i * columns, i * columns + columns),
  );
  const heights = rows.map((row) => Math.max(...row.map((t) => t.crop.height)) + 47);
  const board = createCanvas(
    columns * w,
    heights.reduce((a, b) => a + b, 0),
  );
  const ctx = board.getContext("2d");
  ctx.fillStyle = "#eef1f4";
  ctx.fillRect(0, 0, board.width, board.height);
  let y = 0;
  rows.forEach((row, r) => {
    row.forEach(({ id, crop }, n) => {
      const x = n * w;
      ctx.fillStyle = "#fff";
      ctx.fillRect(x + 3, y + 3, w - 6, heights[r] - 6);
      ctx.fillStyle = "#0753ac";
      ctx.font = "bold 23px sans-serif";
      ctx.fillText("#" + id + "  x1", x + 10, y + 27);
      ctx.drawImage(crop, x + 10, y + 34);
    });
    y += heights[r];
  });
  return board;
}
