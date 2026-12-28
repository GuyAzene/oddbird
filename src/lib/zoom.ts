import type { Puzzle } from "./puzzle";

export function boardSizes(
  puzzle: Pick<Puzzle, "rows" | "cols"> | undefined,
  width: number,
  height: number,
  phone: boolean,
) {
  const { rows, cols } = puzzle ?? { rows: 1, cols: 1 };
  // The canvas has 8px of padding on each side. Map always uses this full fit.
  const across = (width - 16) / cols;
  const fitted = Math.max(1, Math.min(across, (height - 16) / rows));
  const normal =
    Math.max(rows, cols) <= 10
      ? Math.max(64, Math.min(100, fitted))
      : phone
        ? Math.max(56, Math.floor((width - 10) / Math.max(1, Math.round((width - 10) / 65))))
        : Math.max(52, Math.min(76, Math.floor((width - 18) / cols)));

  // On short desktops, let tall puzzles scroll vertically to keep clues readable.
  // Keep all columns visible unless that would shrink cells below 32px.
  const desktop = Math.max(fitted, Math.min(42, across), 32);
  const defaultZoom = phone ? 0.58 : Math.min(1, desktop / normal);
  return { fitted, normal, defaultZoom };
}
