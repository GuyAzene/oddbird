import { arrowHead, startsFor } from "./arrows";
import { displayClue } from "./blanks";
import { gridFor, pictureKey, type Puzzle } from "./puzzle";

const rule = "#55475b";

function direction(text: string, fallback: Puzzle["direction"]) {
  const first = text.match(/\p{L}/u)?.[0];
  if (!first) return fallback;
  return /[\p{Script=Hebrew}\p{Script=Arabic}]/u.test(first) ? "rtl" : "ltr";
}

// Wrap whole words in logical order. Drawing each complete line in one call
// keeps Hebrew punctuation, combining marks and mixed-direction text intact.
function definition(ctx: CanvasRenderingContext2D, text: string, height: number, family: string) {
  const words = displayClue(text).trim().split(/\s+/);
  const width = 94;
  const available = height - Math.min(height * 0.1, 4);
  let size = 23;
  let lines: string[];
  for (;;) {
    ctx.font = `600 ${size}px ${family}`;
    lines = [];
    let line = "";
    for (const word of words) {
      const next = line ? line + " " + word : word;
      if (line && ctx.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
    if (
      size < 1 ||
      (lines.length * size * 1.1 <= available &&
        (size <= 12 || lines.every((line) => ctx.measureText(line).width <= width)))
    )
      break;
    size *= 0.92;
  }
  lines.forEach((line, i) => {
    const y = height / 2 + (i - (lines.length - 1) / 2) * size * 1.1;
    ctx.fillText(line, 50, y, width);
  });
}

async function printImages(puzzle: Puzzle) {
  const photos = new Map<string, HTMLImageElement>();
  await Promise.all(
    Object.entries(puzzle.sources ?? {}).map(async ([key, url]) => {
      // Never embed a full-page scan or fetch an external resource.
      if (key === "page" || !url.startsWith("data:image/jpeg;base64,")) return;
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
        photos.set(key, image);
      } catch {
        // Leave this cell in typed mode if its crop is damaged.
      }
    }),
  );
  return photos;
}

// Render from the puzzle itself, independent of viewport clipping, live cursors
// and current zoom. Bound the bitmap and release it promptly on mobile.
export async function puzzleImage(
  puzzle: Puzzle,
  letters: Record<number, string>,
  credit?: string,
): Promise<Blob> {
  const grid = gridFor(puzzle);
  const starts = startsFor(puzzle, grid);
  const [photos] = await Promise.all([printImages(puzzle), document.fonts.ready]);
  const theme = getComputedStyle(document.documentElement);
  const ink = theme.getPropertyValue("--ink");
  const clue = theme.getPropertyValue("--clue");
  const family = theme.fontFamily;
  const width = puzzle.cols * 100;
  const height = puzzle.rows * 100;
  const margin = 30;
  const top = margin + (puzzle.title ? 57 : 0) + (credit ? 36 : 0);
  const scale = Math.min(2.56, 3200 / Math.max(width + 2 * margin, height + top + margin));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round((width + 2 * margin) * scale);
  canvas.height = Math.round((height + top + margin) * scale);
  const error = new Error("Couldn’t create the puzzle image. Please try again.");
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw error;
    ctx.fillStyle = theme.getPropertyValue("--paper");
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.translate(margin, top);
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillStyle = ink;
    if (puzzle.title) {
      ctx.direction = direction(puzzle.title, puzzle.direction);
      ctx.font = `750 40px ${theme.getPropertyValue("--display")}`;
      ctx.fillText(puzzle.title, width / 2, margin + 15 - top, width);
    }
    if (credit) {
      ctx.direction = direction(credit, puzzle.direction);
      ctx.font = `500 25px ${family}`;
      ctx.fillText(credit, width / 2, -33, width);
    }
    ctx.direction = puzzle.direction;
    ctx.fillStyle = theme.getPropertyValue("--white");
    ctx.fillRect(0, 0, width, height);
    const head = new Path2D(arrowHead);
    grid.entries.forEach(({ blocked, clues }, cell) => {
      ctx.save();
      ctx.translate((cell % puzzle.cols) * 100, Math.floor(cell / puzzle.cols) * 100);
      ctx.fillStyle = ink;
      const photo = photos.get(String(cell));
      if (blocked) ctx.fillRect(0, 0, 100, 100);
      else if (clues.length && photo) ctx.drawImage(photo, 0, 0, 100, 100);
      else if (clues.length) {
        ctx.fillStyle = clue;
        ctx.fillRect(0, 0, 100, 100);
        const part = 100 / clues.length;
        for (const [index, id] of clues.entries()) {
          ctx.fillStyle = rule;
          if (index) ctx.fillRect(0, -0.6, 100, 1.2);
          ctx.fillStyle = ink;
          const text = puzzle.clues[id].text || "?";
          ctx.direction = direction(text, puzzle.direction);
          definition(ctx, text, part, family);
          ctx.translate(0, part);
        }
      } else {
        const number = starts[cell][0]?.number;
        if (number !== undefined) {
          ctx.font = `700 17px ${family}`;
          ctx.textAlign = "start";
          ctx.fillText(String(number), puzzle.direction === "rtl" ? 94 : 6, 14, 43);
          ctx.textAlign = "center";
        }
        for (const { arrow } of starts[cell]) {
          if (!arrow) continue;
          ctx.save();
          ctx.translate(arrow.x, arrow.y);
          ctx.lineWidth = 2.6;
          ctx.strokeStyle = ink;
          ctx.stroke(new Path2D(arrow.path));
          ctx.translate(arrow.tipX, arrow.tipY);
          ctx.rotate((arrow.angle * Math.PI) / 180);
          ctx.fill(head);
          ctx.restore();
        }
        if (letters[cell]) {
          ctx.font = `650 51px ${family}`;
          ctx.fillText(letters[cell], 50, 52, 58);
        }
      }
      ctx.restore();
    });
    ctx.fillStyle = rule;
    for (let x = 100; x < width; x += 100) ctx.fillRect(x - 0.6, 0, 1.2, height);
    for (let y = 100; y < height; y += 100) ctx.fillRect(0, y - 0.6, width, 1.2);
    // Cover the interior rules with a single crop. A missing picture would
    // remove a clue, so never offer an incomplete export in either view.
    for (const picture of puzzle.pictures ?? []) {
      const image = photos.get(pictureKey(picture));
      if (!image) throw new Error("The puzzle picture is unavailable.");
      ctx.drawImage(
        image,
        (picture.cell % puzzle.cols) * 100 + 0.6,
        Math.floor(picture.cell / puzzle.cols) * 100 + 0.6,
        picture.cols * 100 - 1.2,
        picture.rows * 100 - 1.2,
      );
    }
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = ink;
    ctx.strokeRect(0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(error)), "image/png");
    });
  } finally {
    canvas.width = canvas.height = 1;
  }
}
