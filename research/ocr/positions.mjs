// Compare where rules occur relative to visible text in reading order.
// T means visible ink, including punctuation. It says nothing about word count.
import { findBlankLines } from "./blanks.mjs";
import { pageData, segments } from "./page.mjs";
import { clueKey, labels, structure } from "./measure.mjs";
import { normalizeBlanks } from "../../src/lib/blanks.ts";

export function textPattern(s) {
  return normalizeBlanks(s)
    .split("__")
    .map((group) => (/\S/u.test(group) ? "T" : ""))
    .join("_");
}

export function imagePattern(crop, direction) {
  const rules = findBlankLines(crop);
  if (!rules.length) return "T";
  const { width: w, height: h } = crop;
  const pixels = crop.getContext("2d").getImageData(0, 0, w, h).data;
  // Estimate the row from the baseline of a rule. Works for separated,
  // near-horizontal text in these cells. A touching rule may disappear.
  const rtl = direction === "rtl";
  const lines = rules
    .map(({ left, top, width, height }) => ({
      x: rtl ? w - left - width : left,
      end: rtl ? w - left : left + width,
      base: top + height / 2,
    }))
    .sort((a, b) => a.base - b.base);
  const sorted = [];
  for (const rule of lines) {
    const prev = sorted.at(-1);
    if (prev && rule.base - prev.base < w * 0.055) prev.items.push(rule);
    else sorted.push({ base: rule.base, items: [rule] });
  }
  const order = sorted.flatMap((line) => line.items.sort((a, b) => a.x - b.x));
  const ink = new Uint32Array(order.length + 1);
  const border = Math.round(w * 0.025);
  for (let y = border; y < h - border; y++) {
    for (let x = border; x < w - border; x++) {
      if (pixels[4 * (y * w + (rtl ? w - 1 - x : x)) + 1] >= 128) continue;
      let i = 0,
        ignore = false;
      for (const b of order) {
        if (y < b.base - w * 0.15) break;
        if (y <= b.base + w * 0.042) {
          if (x < b.x) break;
          if (x < b.end) {
            ignore = true;
            break;
          }
        }
        i++;
      }
      if (!ignore) ink[i]++;
    }
  }
  return Array.from(ink)
    .map((area) => (area > w * w * 0.003 ? "T" : ""))
    .join("_");
}

async function compare(page, limit) {
  const data = await pageData(page, limit);
  if (!structure(page, data.scan).ok) return { page, limit, error: "Grid mismatch" };
  let items;
  try {
    items = segments(data);
  } catch (e) {
    return { page, limit, error: e.message };
  }
  const reference = labels(page);
  const mismatches = [];
  let positive = 0,
    hits = 0;
  for (const { arrow, crop, id } of items) {
    const clue = reference.clues.find((c) => clueKey(c) === clueKey(arrow));
    const expected = textPattern(clue.text);
    const observed = imagePattern(crop, data.scan.direction);
    if (expected.includes("_")) positive++;
    if (observed !== expected) mismatches.push({ id, observed, expected });
    else if (expected.includes("_")) hits++;
  }
  return { page, limit, total: items.length, positive, hits, mismatches };
}
if (import.meta.main) {
  const out = [];
  for (const page of ["phone", "screen", ...(process.env.REFERENCE_ENGLISH ? ["english"] : [])]) {
    for (const limit of [2200, 1280, 1024]) out.push(await compare(page, limit));
  }
  console.log(JSON.stringify(out, null, 2));
}
