import { directions, step, type gridFor, type Puzzle } from "./puzzle";

type Grid = ReturnType<typeof gridFor>;
const vectors = { left: [-1, 0, 180], right: [1, 0, 0], up: [0, -1, -90], down: [0, 1, 90] };
export const arrowHead = "M-1 -6 L10 0 L-1 6Z";

// Both SVG and PNG use 100 units per square. Enter through the edge touching
// the clue, then turn if necessary to point along the answer.
function arrowFor(puzzle: Puzzle, grid: Grid, id: number) {
  const { cell, start, dir } = puzzle.clues[id];
  if (cell === null) return;
  const entry = directions.find((d) => step(puzzle, cell, d) === start) ?? dir;
  const [dx, dy] = vectors[entry];
  const [tx, ty, angle] = vectors[dir];
  const group = grid.entries[cell].clues;
  const offset = (100 * (group.indexOf(id) + 0.5)) / group.length;
  const x = 50 - 50 * dx;
  const y = dy ? 50 - 50 * dy : offset;
  const turn = entry === dir ? 0 : 9;
  const tipX = dx * 13 + tx * turn;
  const tipY = dy * 13 + ty * turn;
  return {
    x,
    y,
    tipX,
    tipY,
    angle,
    // A tag can take the place of the straight shaft. Keep elbows visible.
    tag: turn ? undefined : { x: x + tipX, y: y + tipY },
    origin: `translate(${x} ${y})`,
    path: `M0 0 l${dx * 13} ${dy * 13} l${tx * turn} ${ty * turn}`,
    head: `translate(${tipX} ${tipY}) rotate(${angle})`,
  };
}

export function startsFor(puzzle: Puzzle, grid: Grid) {
  return grid.entries.map((entry, cell) =>
    entry.words
      .filter((id) => puzzle.clues[id].start === cell)
      .map((id) => ({
        id,
        arrow: arrowFor(puzzle, grid, id),
        number: puzzle.clues[id].number,
      })),
  );
}
