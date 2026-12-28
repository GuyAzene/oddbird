export type Direction = "left" | "right" | "up" | "down";
export type Clue = {
  cell: number | null;
  start: number;
  dir: Direction;
  text: string;
  number?: number;
  uncertain?: boolean;
};
export type Puzzle = {
  title: string;
  sources?: Record<string, string>;
  rows: number;
  cols: number;
  direction: "rtl" | "ltr";
  kind: "arrowword" | "crossword";
  blocks: number[];
  clues: Clue[];
};

export const symbols = { left: "←", right: "→", up: "↑", down: "↓" };
export const directions = Object.keys(symbols) as Direction[];
export const opposite = { left: "right", right: "left", up: "down", down: "up" } as const;

// The toolbar and repeated taps turn in the same order, even at a shared start.
export function crossingClue(words: readonly number[], current: number): number | undefined {
  const index = words.indexOf(current);
  if (index < 0 || words.length < 2) return;
  return words[(index + 1) % words.length];
}

// Physical indices always run from the top left. A bent arrow's first step
// from the clue cell can be different from the direction of the answer.
export function step(p: Pick<Puzzle, "cols" | "rows">, index: number, dir: Direction) {
  const { cols, rows } = p;
  const row = Math.floor(index / cols),
    col = index % cols;
  if (index < 0 || index >= rows * cols) return -1;
  switch (dir) {
    case "left":
      return col > 0 ? index - 1 : -1;
    case "right":
      return col < cols - 1 ? index + 1 : -1;
    case "up":
      return row > 0 ? index - cols : -1;
    case "down":
      return row < rows - 1 ? index + cols : -1;
  }
}

export function gridFor(p: Puzzle) {
  const entries = Array.from({ length: p.rows * p.cols }, () => ({
    blocked: false,
    clues: [] as number[],
    words: [] as number[],
  }));
  for (const i of p.blocks) if (entries[i]) entries[i].blocked = true;
  p.clues.forEach(({ cell }, id) => {
    if (cell !== null && entries[cell]) entries[cell].clues.push(id);
  });
  const empty = (i: number) => !!entries[i] && !entries[i].blocked && !entries[i].clues.length;
  const words = p.clues.map(({ start, dir }, id) => {
    const path = [];
    for (let i = start; empty(i); i = step(p, i, dir)) {
      entries[i].words.push(id);
      path.push(i);
    }
    return path;
  });
  return { entries, words, empty, total: entries.filter((_, i) => empty(i)).length };
}

export function crossword(p: Puzzle): Puzzle {
  const across = p.direction === "rtl" ? "left" : "right";
  const blocked = new Set(p.blocks);
  const open = (i: number) => i >= 0 && !blocked.has(i);
  const clues: Clue[] = [];
  let count = 0;
  for (let n = 0; n < p.rows * p.cols; n++) {
    const i = p.direction === "rtl" ? n + p.cols - 1 - 2 * (n % p.cols) : n;
    if (!open(i)) continue;
    let hasNumber = false;
    for (const dir of [across, "down"] as const) {
      if (open(step(p, i, opposite[dir])) || !open(step(p, i, dir))) continue;
      if (!hasNumber) count++;
      hasNumber = true;
      const old = p.clues.find((c) => c.start === i && c.dir === dir);
      clues.push({
        cell: null,
        start: i,
        dir,
        number: count,
        text: old?.text ?? "",
        uncertain: old?.uncertain ?? true,
      });
    }
  }
  return { ...p, kind: "crossword", clues };
}
