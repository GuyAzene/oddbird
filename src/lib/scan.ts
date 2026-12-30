import type { Direction, Picture } from "./puzzle";

/** All positions use the original image's pixel coordinates, regardless of script. */
export type Bounds = { x: number; y: number; width: number; height: number };
export type Arrow = { cell: number; start: number; dir: Direction };
export type ScanResult = {
  rows: number;
  cols: number;
  bounds: Bounds;
  cells?: Bounds[];
  clueCells: number[];
  blocks: number[];
  pictures?: Picture[];
  arrows?: Arrow[];
  direction: "rtl" | "ltr";
  /** Fraction of grid-line segments found. This does not measure OCR quality. */
  confidence: number;
};

export function cellBounds(
  scan: Pick<ScanResult, "cols" | "rows" | "bounds" | "cells">,
  index: number,
): Bounds {
  if (scan.cells?.[index]) return scan.cells[index];
  const width = scan.bounds.width / scan.cols;
  const height = scan.bounds.height / scan.rows;
  return {
    x: scan.bounds.x + (index % scan.cols) * width,
    y: scan.bounds.y + Math.floor(index / scan.cols) * height,
    width,
    height,
  };
}

const strips = 24;
// A full ridge contributes 48 per sample, plus up to 20% for a particularly
// straight line. Weaker segments help trace a grid once its pitch is known.
const strongLine = 47;
type Peak = { at: number; strength: number };

/**
 * Project dark lines in short strips. A single projection across the whole
 * image would smear the grid when the page bows or the phone is tilted.
 * Contrast against nearby paper reduces sensitivity to shadows.
 */
function peaksInStrip(
  gray: Uint8Array,
  size: number,
  length: number,
  across: number,
  along: number,
  band: number,
) {
  const radius = Math.max(2, Math.round(Math.max(size, length) / 440));
  const spread = Math.min(2, Math.ceil(radius / 2));
  const projection = new Float32Array(size);
  const lo = Math.floor((length * band) / strips);
  const hi = Math.floor((length * (band + 1)) / strips);
  const step = Math.ceil((hi - lo) / 48);
  const samples = Math.ceil((hi - lo) / step);
  const ridge = new Uint8Array(size);
  for (let y = lo; y < hi; y += step) {
    for (let x = 0, i = y * along; x < size; x++, i += across) {
      const left = gray[i - Math.min(x, radius) * across];
      const right = gray[i + Math.min(size - 1 - x, radius) * across];
      // Include edges of solid black crossword blocks.
      const edge = gray[i] < 150 ? Math.abs(left - right) * 0.3 : 0;
      const delta = Math.min(left, right) + edge - gray[i];
      if (delta < 12) continue;
      const value = Math.min(48, delta * 1.6);
      for (let j = Math.max(0, x - spread); j <= Math.min(size - 1, x + spread); j++) {
        ridge[j] = Math.max(ridge[j], value);
      }
      projection[x] += value * 0.2;
    }
    for (let x = 0; x < size; x++) projection[x] += ridge[x];
    ridge.fill(0);
  }
  const peaks: Peak[] = [];
  for (let x = 0; x < size; x++) {
    const strength = projection[x] / samples;
    if (strength < 26) continue;
    const last = peaks.at(-1);
    if (!last || x - last.at > 2 * radius) peaks.push({ at: x, strength });
    else if (strength > last.strength) peaks[peaks.length - 1] = { at: x, strength };
  }
  return peaks;
}

// Adjacent high-contrast ridges largely repeat the pitch of the grid. Text
// strokes and rules bisecting a clue cell repeat less consistently.
function estimatePitch(bands: Peak[][], size: number) {
  const gaps: number[] = [];
  for (const band of bands) {
    let last: number | undefined;
    for (const p of band) {
      if (p.strength < strongLine) continue;
      if (last !== undefined && p.at - last >= Math.max(10, size / 64)) gaps.push(p.at - last);
      last = p.at;
    }
  }
  gaps.sort((a, b) => a - b);
  let pitch = 0;
  let count = 0;
  let from = 0;
  for (let i = 0; i < gaps.length; i++) {
    while (gaps[from] * 1.14 < gaps[i]) from++;
    if (i + 1 - from > count) {
      count = i + 1 - from;
      pitch = gaps[Math.floor((i + from) / 2)];
    }
  }
  return count >= strips / 2 ? pitch : 0;
}

function nearest(band: Peak[], target: number, tolerance: number) {
  let found: Peak | undefined;
  for (const p of band) {
    if (p.at > target + tolerance) break;
    if (Math.abs(p.at - target) <= tolerance) {
      found = p;
      tolerance = Math.abs(p.at - target);
    }
  }
  return found;
}

function detectAxis(gray: Uint8Array, size: number, length: number, horizontal: boolean) {
  const bands = Array.from({ length: strips }, (_, b) =>
    peaksInStrip(gray, size, length, horizontal ? 1 : length, horizontal ? size : 1, b),
  );
  const pitch = estimatePitch(bands, size);
  if (!pitch) return;
  let anchor = 0;
  let lines: number[] = [];
  let best = 0;
  // Penalize gaps filled by weak text strokes. This keeps columns of
  // numbered clues outside a crossword from extending its grid.
  for (const [i, band] of bands.entries()) {
    for (const p of band) {
      const run = [p.at];
      let score = p.strength - strongLine;
      for (;;) {
        const match = nearest(band, run[run.length - 1] + pitch, pitch * 0.13);
        if (!match) break;
        score += match.strength - strongLine;
        run.push(match.at);
        if (score > best) {
          lines = run.slice();
          anchor = i;
          best = score;
        }
      }
    }
  }
  if (lines.length < 4 || lines.length > 41 || lines.at(-1)! - lines[0] < size * 0.32) return;

  // Track each line outward from the best strip, ignoring missing segments.
  const tracks: number[][] = [];
  tracks[anchor] = lines;
  let hits = lines.length;
  for (const sign of [-1, 1]) {
    for (let b = anchor + sign; b >= 0 && b < strips; b += sign) {
      tracks[b] = tracks[b - sign].map((previous) => {
        const match = nearest(bands[b], previous, pitch * 0.18);
        if (!match) return previous;
        hits++;
        return match.at;
      });
    }
  }
  const support = hits / (strips * lines.length);
  if (support < 0.28) return;
  const middle = tracks[Math.floor(strips / 2)];
  return {
    size: lines.length - 1,
    pitch,
    support,
    start: Math.min(...tracks.map((track) => track[0])),
    end: Math.max(...tracks.map((track) => track[lines.length - 1])),
    center: (i: number) => (middle[i] + middle[i + 1]) / 2,
    at: (i: number, pos: number) => {
      const b = Math.max(0, Math.min(strips - 1, (pos * strips) / length - 0.5));
      const a = Math.floor(b);
      return Math.round(tracks[a][i] + (b - a) * (tracks[Math.ceil(b)][i] - tracks[a][i]));
    },
  };
}

// Ignore arrows around the perimeter and crossword numbers in top corners.
// A dark background indicates a block. Text on light paper indicates a clue.
function interior(gray: Uint8Array, stride: number, box: Bounds) {
  const histogram = new Uint32Array(256);
  let count = 0;
  let darkestLowerPixel = 255;
  for (let y = Math.ceil(box.y + box.height * 0.3); y < box.y + box.height * 0.7; y++) {
    for (let x = Math.ceil(box.x + box.width * 0.3); x < box.x + box.width * 0.7; x++) {
      const pixel = gray[y * stride + x];
      histogram[pixel]++;
      if (y >= box.y + box.height * 0.5) darkestLowerPixel = Math.min(darkestLowerPixel, pixel);
      count++;
    }
  }
  let paper = 255;
  let n = 0;
  while (paper > 0 && (n += histogram[paper]) < count * 0.1) paper--;
  let ink = 0;
  for (let i = 0; i < paper - 32; i++) ink += histogram[i];
  return { paper, ink: darkestLowerPixel < paper - 32 ? ink / count : 0 };
}

// A picture erases several adjacent line segments. Check each expected
// internal border for a dark ridge that continues along most of the edge.
// Give a tilted line a little room to drift within the square.
function ruled(gray: Uint8Array, stride: number, box: Bounds, vertical: boolean) {
  const origin = box.y * stride + box.x;
  const along = vertical ? stride : 1;
  const across = vertical ? 1 : stride;
  const length = vertical ? box.height : box.width;
  const radius = Math.max(2, Math.round((vertical ? box.width : box.height) * 0.045));
  const hits = new Uint8Array(radius * 2 + 1);
  const ridge = new Uint8Array(hits.length + 2);
  for (let sample = 2; sample < 22; sample++) {
    const start = origin + Math.floor((sample * length) / 24) * along;
    for (let offset = -radius; offset <= radius; offset++) {
      const i = start + offset * across;
      const a = gray[i - radius * across];
      const b = gray[i + radius * across];
      const contrast = Math.min(a, b) + 0.25 * Math.abs(a - b) - gray[i];
      ridge[offset + radius + 1] = contrast >= 21 ? 1 : 0;
    }
    // A real line stays within a pixel of the same offset for at least 13
    // of 20 samples. Texture elsewhere along the boundary doesn't count.
    for (let i = 0; i < hits.length; i++) {
      hits[i] += ridge[i] | ridge[i + 1] | ridge[i + 2];
      if (hits[i] >= 13) return true;
    }
  }
  return false;
}

// Reject a plain white cutout or a solid group of black crossword blocks.
function hasDetail(gray: Uint8Array, stride: number, cells: Bounds[], region: number[]) {
  const shades = new Uint32Array(256);
  for (const i of region) {
    const box = cells[i];
    for (let y = 1; y <= 8; y++) {
      const row = (box.y + Math.floor((y * box.height) / 9)) * stride;
      for (let x = 1; x <= 8; x++) shades[gray[row + box.x + Math.floor((x * box.width) / 9)]]++;
    }
  }
  function percentile(fraction: number) {
    let remaining = region.length * 64 * fraction;
    for (let i = 0; i < shades.length; i++) {
      remaining -= shades[i];
      if (remaining <= 0) return i;
    }
    return 255;
  }
  return percentile(0.95) - percentile(0.05) > 48;
}

function findPictures(gray: Uint8Array, stride: number, cols: number, cells: Bounds[]) {
  const pictures: Picture[] = [];
  const covered = new Set<number>();
  const left = cells.map((box, i) => i % cols !== 0 && !ruled(gray, stride, box, true));
  const top = cells.map((box, i) => i >= cols && !ruled(gray, stride, box, false));
  const visited = new Set<number>();
  // Flood across missing edges. Each component starts at its first square
  // in reading order. Require a full rectangle at least two squares per side.
  for (let cell = 0; cell < cells.length; cell++) {
    if (visited.has(cell) || (!left[cell + 1] && !top[cell + cols])) continue;
    const region = [cell];
    visited.add(cell);
    let minCol = cell % cols;
    let maxCol = minCol;
    let bottom = cell;
    for (const i of region) {
      minCol = Math.min(minCol, i % cols);
      maxCol = Math.max(maxCol, i % cols);
      bottom = Math.max(bottom, i);
      if (left[i]) visit(i - 1);
      if (top[i]) visit(i - cols);
      if (left[i + 1]) visit(i + 1);
      if (top[i + cols]) visit(i + cols);
    }
    function visit(i: number) {
      if (visited.has(i)) return;
      visited.add(i);
      region.push(i);
    }
    const width = maxCol - minCol + 1;
    const rows = Math.floor(bottom / cols) - Math.floor(cell / cols) + 1;
    if (width < 2 || rows < 2 || width * rows !== region.length) continue;
    if (!hasDetail(gray, stride, cells, region)) continue;
    pictures.push({ cell, rows, cols: width });
    for (const i of region) covered.add(i);
  }
  return { pictures, covered };
}

// Look just inside the answer cell at its shared edge with a clue. The
// coordinate u is distance into the square, v is position along the edge.
// The stem of a bent arrow is closer to the edge than its tip. Their
// relative positions along the edge tell us which way the arrow bends.
function arrowAtEdge(
  gray: Uint8Array,
  stride: number,
  box: Bounds,
  paper: number,
  side: Direction,
) {
  const horizontal = side === "left" || side === "right";
  const ink: { u: number; v: number }[] = [];
  const bins = new Uint32Array(21);
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      if (gray[(y + box.y) * stride + x + box.x] > paper - 38) continue;
      const u0 = horizontal ? x / box.width : y / box.height;
      const u = side === "left" || side === "up" ? 1 - u0 : u0;
      const v = horizontal ? y / box.height : x / box.width;
      if (u < 0.06 || u > 0.23 || v < 0.085 || v > 0.915) continue;
      ink.push({ u, v });
      const bin = Math.round(v * 20);
      for (let i = bin - 1; i <= bin + 1; i++) bins[i]++;
    }
  }
  // Two arrows may enter the same square. Use the strongest mark on this side.
  const peak = bins.indexOf(Math.max(...bins)) / 20;
  const mark = ink.filter((p) => Math.abs(p.v - peak) < 0.15);
  const density = mark.length / (box.width * box.height);
  if (density < 0.003 || density > 0.04) return;
  const u = mark.reduce((s, p) => s + p.u, 0) / mark.length;
  if (u < 0.09 || u > 0.2) return;
  const v = mark.reduce((s, p) => s + p.v, 0) / mark.length;
  const depth = mark.reduce((s, p) => s + (p.u - u) ** 2, 0);
  const span = mark.reduce((s, p) => s + (p.v - v) ** 2, 0);
  if (span < depth * 0.15) return; // A thin line along the outer frame.
  if (span < 1.6 * depth) return side;
  const bend = mark.reduce((s, p) => s + (p.v - v) * (u - p.u), 0);
  if (horizontal) return bend > 0 ? "up" : "down";
  return bend > 0 ? "left" : "right";
}

function findArrows(
  gray: Uint8Array,
  stride: number,
  cols: number,
  cells: Bounds[],
  clues: number[],
  blocks: number[],
  paper: number[],
) {
  const result: Arrow[] = [];
  const blocked = new Set([...clues, ...blocks]);
  // Order estimates top to bottom for horizontally split clues.
  const step = { up: -cols, left: -1, right: 1, down: cols };
  function open(cell: number, side: Direction) {
    const next = cell + step[side];
    return cells[next] && Math.abs((cell % cols) - (next % cols)) <= 1 && !blocked.has(next);
  }
  for (const cell of clues) {
    for (const side of Object.keys(step) as Direction[]) {
      if (!open(cell, side)) continue;
      const start = cell + step[side];
      const dir = arrowAtEdge(gray, stride, cells[start], paper[start], side);
      if (!dir) continue;
      if (open(start, dir)) {
        result.push({ cell, start, dir });
      } else if (dir !== side) {
        // If the estimated turn is out of bounds, try its opposite.
        const opposite = { up: "down", down: "up", left: "right", right: "left" } as const;
        if (open(start, opposite[dir])) result.push({ cell, start, dir: opposite[dir] });
      }
    }
  }
  return result;
}

/** Estimate an upright rectangular puzzle from a scan or near-frontal photo.
 * The first row is at the top and indices always increase left to right.
 */
export function scanImage({ width, height, data }: ImageData): ScanResult | null {
  if (Math.min(width, height) < 64) return null;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const p = 4 * i;
    const tone = (data[p] + data[p + 1] * 2 + data[p + 2]) >> 2;
    gray[i] = 255 - ((255 - tone) * data[p + 3]) / 255;
  }
  const x = detectAxis(gray, width, height, true);
  const y = detectAxis(gray, height, width, false);
  if (!x || !y || Math.max(x.pitch, y.pitch) > 1.5 * Math.min(x.pitch, y.pitch)) return null;
  const bounds = { x: x.start, y: y.start, width: x.end - x.start, height: y.end - y.start };
  const cols = x.size;
  const rows = y.size;
  const cells: Bounds[] = [];
  const clueCells: number[] = [];
  const blocks: number[] = [];
  const paper: number[] = [];
  for (let i = 0; i < cols * rows; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const left = x.at(col, y.center(row));
    const top = y.at(row, x.center(col));
    const box = {
      x: left,
      y: top,
      width: x.at(col + 1, y.center(row)) - left,
      height: y.at(row + 1, x.center(col)) - top,
    };
    if (box.width < x.pitch / 2 || box.height < y.pitch / 2) return null;
    cells.push(box);
    const center = interior(gray, width, box);
    paper.push(center.paper);
    if (center.paper < 95) blocks.push(i);
    else if (center.ink > 0.025) clueCells.push(i);
  }
  const { pictures, covered } = findPictures(gray, width, cols, cells);
  const clues = clueCells.filter((i) => !covered.has(i));
  const solid = blocks.filter((i) => !covered.has(i));
  // A picture can have arrows anywhere on its perimeter. Keep the edge
  // square as the arrow's origin, even when the arrow immediately bends.
  const arrows = findArrows(gray, width, cols, cells, [...clues, ...covered], solid, paper);
  const left = arrows.filter((a) => a.dir === "left").length;
  const right = arrows.filter((a) => a.dir === "right").length;
  const confidence = Math.min(
    1,
    (x.support * height) / bounds.height,
    (y.support * width) / bounds.width,
  );
  return {
    rows,
    cols,
    cells,
    bounds,
    clueCells: clues,
    blocks: solid,
    ...(pictures.length && { pictures }),
    confidence,
    direction: left > right ? "rtl" : "ltr",
    arrows,
  };
}
