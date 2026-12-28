import type { Direction } from "./puzzle";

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
  for (let y = Math.ceil(box.y + box.height * 0.28); y < box.y + box.height * 0.72; y++) {
    for (let x = Math.ceil(box.x + box.width * 0.28); x < box.x + box.width * 0.72; x++) {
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

// Look just inside the answer cell at its shared edge with a clue. The
// coordinate u is distance into the square, v is position along the edge.
// An elbow has most of its ink parallel to the edge. The sparse tail points
// away from the arrowhead, so the sign of the skew identifies the turn.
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
  if (span < 1.6 * depth) return side;
  const skew = mark.reduce((s, p) => s + (p.v - v) ** 3, 0);
  if (horizontal) return skew > 0 ? "up" : "down";
  return skew > 0 ? "left" : "right";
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
  const arrows = findArrows(gray, width, cols, cells, clueCells, blocks, paper);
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
    clueCells,
    blocks,
    confidence,
    direction: left > right ? "rtl" : "ltr",
    arrows,
  };
}
