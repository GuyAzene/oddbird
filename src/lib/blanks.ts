// Inputs and tooltips need a single glyph. Keep en dashes, em dashes and
// Hebrew maqaf available as punctuation.
export const blankLine = "―";

export function normalizeBlanks(text: string): string {
  return (
    text
      .replaceAll(blankLine, "__")
      .replaceAll("＿", "__")
      // OCR can split a line into isolated underscores. Two complete runs
      // separated by space, as in "לילה טוב __ __", are two different blanks.
      .replace(/(?<!_)_(?:[\s\u200b]+_(?!_))+/gu, "__")
      .replace(/_+/g, "__")
  );
}

export function displayClue(text: string): string {
  return normalizeBlanks(text).replaceAll("__", blankLine);
}

export function blankLabel(text: string): string {
  return /\p{Script=Hebrew}/u.test(text.match(/\p{L}/u)?.[0] ?? "") ? "מקום ריק" : "blank";
}

export function spokenClue(text: string): string {
  return displayClue(text).replaceAll(blankLine, `(${blankLabel(text)})`);
}
