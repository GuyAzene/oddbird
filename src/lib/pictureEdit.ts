import {
  directions,
  gridFor,
  pictureAt,
  pictureCells,
  pictureLabel,
  step,
  type Picture,
  type Puzzle,
} from "./puzzle";

// Either corner can be selected first, even for a right-to-left puzzle.
export function pictureRect(cols: number, a: number, b: number): Picture {
  const left = Math.min(a % cols, b % cols);
  const top = Math.floor(Math.min(a, b) / cols);
  return {
    cell: top * cols + left,
    cols: Math.abs((a % cols) - (b % cols)) + 1,
    rows: Math.abs(Math.floor(a / cols) - Math.floor(b / cols)) + 1,
  };
}

export function markPicture(p: Puzzle, picture: Picture): Puzzle | null {
  const covered = new Set(pictureCells(picture, p.cols));
  if ([...covered].some((cell) => pictureAt(p, cell))) return null;
  // Clear spurious text/block detections under the picture. A clue outside
  // that now starts inside the picture still needs a human to fix its arrow.
  return {
    ...p,
    pictures: [...(p.pictures ?? []), picture],
    blocks: p.blocks.filter((i) => !covered.has(i)),
    clues: p.clues.filter((c) => c.cell === null || !covered.has(c.cell)),
  };
}

export function removePicture(p: Puzzle, picture: Picture): Puzzle {
  const next = { ...p, pictures: p.pictures?.filter((pic) => pic.cell !== picture.cell) };
  next.clues = p.clues
    .filter((c) => pictureAt(p, c.cell)?.cell !== picture.cell)
    .map((c) => {
      const pic = pictureAt(p, c.cell);
      if (!pic || c.text !== pictureLabel(p, pic)) return c;
      return { ...c, text: pictureLabel(next, pic) };
    });
  return next;
}

// Preserve physical positions across a stride change. A smaller grid clips
// pictures at its boundary, and any changed crop needs its arrows checked.
export function resizeGrid(
  p: Puzzle,
  size: Pick<Puzzle, "rows" | "cols" | "kind" | "direction">,
): Puzzle {
  const { rows, cols, kind } = size;
  const map = (i: number) =>
    i < 0 || i % p.cols >= cols || Math.floor(i / p.cols) >= rows
      ? -1
      : Math.floor(i / p.cols) * cols + (i % p.cols);
  const next: Puzzle = {
    ...p,
    ...size,
    title: p.title === "New " + p.kind ? "New " + kind : p.title,
    blocks: p.blocks.map(map).filter((i) => i >= 0),
    clues: [],
  };
  if (p.pictures) {
    next.pictures = p.pictures
      .filter((pic) => map(pic.cell) >= 0)
      .map((pic) => ({
        cell: map(pic.cell),
        rows: Math.min(pic.rows, rows - Math.floor(pic.cell / p.cols)),
        cols: Math.min(pic.cols, cols - (pic.cell % p.cols)),
      }));
  }
  if (kind !== p.kind) return next;
  for (const clue of p.clues) {
    const cell = clue.cell === null ? null : map(clue.cell);
    if (cell === -1) continue;
    const updated = { ...clue, cell, start: map(clue.start) };
    const before = pictureAt(p, clue.cell);
    const after = pictureAt(next, cell);
    if (before && after) {
      if (clue.text === pictureLabel(p, before)) updated.text = pictureLabel(next, after);
      if (rows !== p.rows || cols !== p.cols) updated.uncertain = true;
    }
    next.clues.push(updated);
  }
  return next;
}

// Each legal first letter has exactly one adjacent square on the picture's
// perimeter. The answer may turn after that first step.
export function pictureStarts(p: Puzzle, picture: Picture, grid = gridFor(p)) {
  return pictureCells(picture, p.cols).flatMap((cell) =>
    directions
      .map((dir) => ({ cell, start: step(p, cell, dir), dir }))
      .filter(({ start }) => grid.empty(start)),
  );
}
