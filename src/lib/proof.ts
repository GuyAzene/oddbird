import { normalizeBlanks } from "./blanks";
import { directions, gridFor, step, type Puzzle } from "./puzzle";

export function inspect(p: Puzzle) {
  const grid = gridFor(p);
  const invalid = p.clues.map(({ cell, start, dir }, id) => {
    if (!grid.empty(start)) return "Choose an open first square.";
    if (
      cell !== null &&
      (!directions.some((d) => step(p, cell, d) === start) || step(p, start, dir) === cell)
    )
      return "Check the arrow and the first square.";
    if (p.clues.some((c, i) => i !== id && c.start === start && c.dir === dir))
      return "Another clue already uses this answer.";
    return "";
  });
  const orphan = grid.entries.findIndex((e, i) => grid.empty(i) && !e.words.length);
  const pending = p.clues.map((c, i) => !!invalid[i] || !c.text.trim());
  const count = pending.filter(Boolean).length;
  const suggestions = p.clues.map((c, i) => !pending[i] && !!c.uncertain);
  return {
    grid,
    invalid,
    orphan,
    pending,
    suggestions,
    count,
    ready: !count && orphan < 0 && grid.total > 0 && p.clues.length > 0,
  };
}

// A player explicitly chooses to use the displayed transcription by creating the room.
// OCR warnings stay in the draft. Missing text and impossible answer paths still block play.
export function roomPuzzle(p: Puzzle): Puzzle | null {
  if (!inspect(p).ready) return null;
  return {
    ...p,
    title: p.title.trim() || (p.kind === "arrowword" ? "New arrowword" : "New crossword"),
    clues: p.clues.map((c) => ({ ...c, text: normalizeBlanks(c.text.trim()), uncertain: false })),
  };
}
