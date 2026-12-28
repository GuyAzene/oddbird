// Keyboard order follows the standard Hebrew layout with the five final keys omitted.
export const hebrewKeyRows = ["קראטופ", "שדגכעיחל", "זסבהנמצת"];

const regular: Record<string, string> = { ך: "כ", ם: "מ", ן: "נ", ף: "פ", ץ: "צ" };

// Only answer squares use regular shapes at crossings and at word endings.
// Keep any combining marks attached to the same letter.
export function answerLetter(value: string) {
  const base = regular[value.charAt(0)];
  return base ? base + value.slice(1) : value;
}

export function answerInput(text: string) {
  const chars = text
    .toUpperCase()
    .normalize("NFC")
    .match(/[\p{L}\p{N}]\p{M}{0,5}/gu);
  return chars?.map(answerLetter) ?? [];
}

// Convex and optimistic edits use the same compact state. Spaces separate
// squares so a letter and any combining marks stay together.
export type AnswerState = { cells: string; tentative?: number[] };

export function editAnswer(state: AnswerState, cell: number, value: string): AnswerState {
  const cells = state.cells.split(" ");
  if ((cells[cell] ?? "") === value) return state;
  cells[cell] = value;
  return { ...state, cells: cells.join(" ").trimEnd() };
}

export function markClue(state: AnswerState, clue: number, tentative: boolean): AnswerState {
  const pending = new Set(state.tentative);
  if (pending.has(clue) === tentative) return state;
  if (tentative) pending.add(clue);
  else pending.delete(clue);
  const next = { ...state };
  if (pending.size) next.tentative = [...pending].sort((a, b) => a - b);
  else delete next.tentative;
  return next;
}
