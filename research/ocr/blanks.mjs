// Set REFERENCE_SCREEN, REFERENCE_PRINT and REFERENCE_HEBREW (optionally REFERENCE_ENGLISH).
// vp exec node --experimental-strip-types research/ocr/blanks.mjs
import { pageData, segments } from "./page.mjs";

// Input is a single contrast-normalized clue from segments(). The detector
// sees only the pixels. Keep separate connected components as separate runs.
export function findBlankLines(crop) {
  const { width: w, height: h } = crop;
  const { data } = crop.getContext("2d").getImageData(0, 0, w, h);
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = Number(data[4 * i + 1] < 128);
  const boxes = [];
  for (let i = 0; i < ink.length; i++) {
    if (!ink[i]) continue;
    let left = w,
      right = -1,
      top = h,
      bottom = -1,
      area = 0;
    const stack = [i];
    ink[i] = 0;
    while (stack.length) {
      const p = stack.pop();
      const x = p % w,
        y = Math.floor(p / w);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      area++;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const next = p + dx + dy * w;
          if (x + dx < 0 || x + dx >= w || !ink[next]) continue;
          ink[next] = 0;
          stack.push(next);
        }
      }
    }
    const width = right - left + 1,
      height = bottom - top + 1;
    // Reject clipped grid rules, short dashes and tall or irregular glyphs.
    // The fill fraction allows for modest skew in the photographed rule.
    if (top === 0 || bottom === h - 1 || width < 0.16 * w || width >= 0.85 * w) continue;
    if (width >= 6 * height && area >= 0.56 * width * height) {
      boxes.push({ left, top, width, height });
    }
  }
  return boxes;
}

// Count matches within each arrow. This cannot certify a run's position in
// the sentence or decide where to insert it into a model's transcription.
async function evaluate(page, limit) {
  const data = await pageData(page, limit);
  const { labels, structure, clueKey } = await import("./measure.mjs");
  if (!structure(page, data.scan).ok) return { page, limit, error: "Grid mismatch" };
  let crops;
  try {
    crops = segments(data);
  } catch (error) {
    return { page, limit, error: error.message };
  }
  const counts = new Map(
    crops.map(({ arrow, crop }) => [clueKey(arrow), findBlankLines(crop).length]),
  );
  const { clues } = labels(page);
  const result = {
    page,
    limit,
    clues: clues.length,
    blankClues: 0,
    runs: 0,
    matched: 0,
    extra: 0,
    missed: 0,
    wrongCounts: [],
  };
  for (const clue of clues) {
    const expected = clue.text.match(/__/g)?.length ?? 0;
    const actual = counts.get(clueKey(clue));
    if (expected) result.blankClues++;
    result.runs += expected;
    result.matched += Math.min(actual, expected);
    result.extra += Math.max(0, actual - expected);
    result.missed += Math.max(0, expected - actual);
    if (actual !== expected) result.wrongCounts.push({ key: clueKey(clue), expected, actual });
  }
  return result;
}

if (import.meta.main) {
  const pages = ["screen", "phone"];
  if (process.env.REFERENCE_ENGLISH) pages.push("english");
  const results = [];
  for (const page of pages) {
    for (const limit of [2200, 1600, 1280, 1024, 768]) results.push(await evaluate(page, limit));
  }
  console.log(JSON.stringify(results, null, 2));
}
