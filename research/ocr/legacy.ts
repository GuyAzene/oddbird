// Frozen two-reader merge for reproducing the original Gemini baseline.
import { assemble } from "../../src/lib/reader";
import type { Puzzle } from "../../src/lib/puzzle";
import type { ScanResult } from "../../src/lib/scan";

type Reading = Parameters<typeof assemble>[1];

// A second result can rescue an unreadable clue without forcing a review of its neighbors.
export function combineReadings(
  scan: ScanResult,
  kind: Puzzle["kind"],
  first: Reading,
  second: Reading,
) {
  const puzzle = assemble(scan, first, kind);
  const check = assemble(scan, second, kind);
  const alternatives = puzzle.clues.map((c, i) => {
    const slot =
      c.cell === null ? 0 : puzzle.clues.slice(0, i).filter((a) => a.cell === c.cell).length;
    const other =
      c.cell === null
        ? check.clues.find((a) => a.number === c.number && a.dir === c.dir)
        : check.clues.filter((a) => a.cell === c.cell)[slot];
    if (!other?.text || puzzle.direction !== check.direction) return "";
    if (c.text === other.text) {
      c.uncertain = !!c.uncertain && !!other.uncertain;
      return "";
    }
    // Missing strokes sometimes cause a model to omit a fill-in line entirely.
    const withBlank =
      !c.text.includes("__") &&
      other.text.includes("__") &&
      other.text.replaceAll("__", "").replace(/\s+/g, " ").trim() === c.text;
    const preferOther = !c.text || withBlank || (c.uncertain && !other.uncertain);
    const alternative = preferOther ? c.text : other.text;
    if (preferOther) c.text = other.text;
    c.uncertain = true;
    return alternative;
  });
  return { puzzle, alternatives };
}
