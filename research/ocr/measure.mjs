// Offline scoring only. The reference never enters an inference request.
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { sample } from "../../tests/fixtures/newspaper.ts";
import { arrows } from "../../tests/fixtures/minis.ts";
import { normalizeBlanks } from "../../src/lib/blanks.ts";

export function typography(s) {
  return s
    .normalize("NFC")
    .replace(/[״“”]/gu, '"')
    .replace(/[׳‘’]/gu, "'")
    .replace(/[–—־‐‑]/gu, "-")
    .replaceAll("…", "...");
}
function distance(a, b) {
  const x = Array.from(a),
    y = Array.from(b);
  let row = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 0; i < x.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < y.length; j++)
      next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + Number(x[i] !== y[j])));
    row = next;
  }
  return row[y.length];
}
export function labels(page) {
  if (page === "english") return arrows;
  if (page !== "phone" && page !== "screen") throw Error("Unknown reference page.");
  const file = process.env.REFERENCE_HEBREW;
  if (!file || !isAbsolute(file))
    throw Error("Set REFERENCE_HEBREW to the absolute path of your private clue JSON file.");
  let texts;
  try {
    texts = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // A JSON parse error can expose the private text in a shared terminal log.
    throw Error("Could not read REFERENCE_HEBREW as a local JSON file.");
  }
  if (
    !Array.isArray(texts) ||
    texts.length !== sample.clues.length ||
    !texts.every((s) => typeof s === "string" && s.trim())
  ) {
    throw Error(
      `REFERENCE_HEBREW must contain a JSON array of ${sample.clues.length} nonempty strings.`,
    );
  }
  return {
    ...sample,
    clues: sample.clues.map((clue, i) => ({ ...clue, text: texts[i] })),
  };
}
export function structure(page, scan) {
  // The public fixture reproduces the geometry, with synthetic clue text.
  const target = page === "english" ? arrows : sample;
  const refCells = [...new Set(target.clues.map((c) => c.cell))];
  const ref = target.clues.map(({ cell, start, dir }) => ({ cell, start, dir }));
  const equals = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const ok =
    scan &&
    scan.rows === target.rows &&
    scan.cols === target.cols &&
    scan.direction === target.direction &&
    equals(scan.blocks, target.blocks) &&
    equals(refCells, scan.clueCells) &&
    equals(ref, scan.arrows);
  return {
    ok: !!ok,
    rows: scan?.rows,
    cols: scan?.cols,
    cells: scan?.clueCells.length,
    arrows: scan?.arrows?.length,
    confidence: scan?.confidence,
  };
}
export function clueKey(c) {
  return [c.cell, c.start, c.dir].join("/");
}
export function score(target, clues, verbose = false) {
  const byKey = new Map(clues.map((c) => [clueKey(c), c]));
  let edits = 0,
    chars = 0,
    blankExact = 0,
    blanks = 0,
    missing = 0;
  const wrong = [],
    content = [],
    review = [],
    silent = [],
    silentContent = [];
  target.clues.forEach((c, i) => {
    const chosen = byKey.get(clueKey(c));
    const text = normalizeBlanks(chosen?.text?.trim() || "");
    const flag = !!chosen?.uncertain || !text;
    const same = text === c.text;
    if (!text) missing++;
    if (flag) review.push(i + 1);
    if (!same) {
      wrong.push(i + 1);
      if (!flag) silent.push(i + 1);
      if (typography(text) !== typography(c.text)) {
        content.push(i + 1);
        if (!flag) silentContent.push(i + 1);
      }
      if (verbose) console.error(i + 1, flag ? "?" : "!", JSON.stringify(text));
    }
    if (c.text.includes("__")) {
      blanks++;
      if (same) blankExact++;
    }
    edits += distance(c.text, text);
    chars += Array.from(c.text).length;
  });
  return {
    total: target.clues.length,
    exact: target.clues.length - wrong.length,
    typographyEquivalent: target.clues.length - content.length,
    edits,
    chars,
    cerPercent: +((edits * 100) / chars).toFixed(2),
    blankExact,
    blanks,
    missing,
    extras:
      clues.length -
      byKey.size +
      [...byKey.keys()].filter((k) => !target.clues.some((c) => clueKey(c) === k)).length,
    wrong,
    content,
    review,
    silent,
    silentContent,
  };
}
export function paired(target, x, y) {
  const find = (arr, key) => arr.find((c) => clueKey(c) === key)?.text?.trim() || "";
  const sameWrong = [],
    disagree = [],
    bothWrong = [];
  target.clues.forEach((c, i) => {
    const k = clueKey(c),
      a = find(x, k),
      b = find(y, k);
    if (a !== b) disagree.push(i + 1);
    if (a !== c.text && b !== c.text) {
      bothWrong.push(i + 1);
      if (a === b && a) sameWrong.push(i + 1);
    }
  });
  return { disagree, sameWrong, bothWrong };
}
