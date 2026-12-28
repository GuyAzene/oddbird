import { cellBounds, type ScanResult } from "./scan.ts";

// Find a printed horizontal separator, including a slight slope from a phone camera.
// Compare each pixel with paper above and below so text strokes don't win by density.
export function dividerRow(patch: ImageData): number | null {
  const { width, height, data } = patch;
  const offset = Math.max(3, Math.round(height * 0.026));
  let best = 0,
    mid = 0;
  for (let y = Math.round(height * 0.2); y < height * 0.8; y++) {
    for (let slope = -6; slope <= 6; slope += 2) {
      let score = 0,
        coverage = 0;
      for (let x = 5; x < width - 5; x += 2) {
        const index = (x + width * (y + Math.round((x / width - 0.5) * slope))) * 4 + 1;
        const delta =
          (data[index - offset * width * 4] + data[index + offset * width * 4]) / 2 - data[index];
        score += Math.min(100, Math.max(0, delta));
        if (delta > 25) coverage++;
      }
      if (coverage > 0.33 * (width - 10) && score > best) {
        best = score;
        mid = y;
      }
    }
  }
  return best > 0 ? mid : null;
}

// A contact sheet gives small print more pixels in the model's input. The
// labels stay tied to physical grid positions even in right-to-left puzzles.
export function clueSheet(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  scan: ScanResult,
  cells: number[],
  improveContrast = false,
) {
  const width = 210,
    height = 250;
  const columns = Math.min(8, cells.length);
  canvas.width = columns * width;
  canvas.height = Math.ceil(cells.length / columns) * height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = "bold 19px sans-serif";
  cells.forEach((id, n) => {
    const x = (n % columns) * width,
      y = Math.floor(n / columns) * height;
    const area = cellBounds(scan, id);
    ctx.fillStyle = "#172232";
    const count = scan.arrows?.filter((a) => a.cell === id).length;
    ctx.fillText("#" + id + (count ? "  x" + count : ""), x + 10, y + 20);
    ctx.drawImage(
      source,
      area.x,
      area.y,
      area.width,
      area.height,
      x + 4,
      y + 27,
      width - 8,
      height - 46,
    );
    const patch = ctx.getImageData(x + 4, y + 27, width - 8, height - 46);
    const split = count === 2 ? dividerRow(patch) : null;
    if (improveContrast) {
      // Normalize the lighting of each cell separately on the second pass.
      // Keep greyscale edges for faint punctuation, vowel marks and dividers.
      const bytes = patch.data;
      const counts = new Uint32Array(256);
      for (let j = 0; j < bytes.length; j += 4) {
        const shade = Math.round((bytes[j] + 2 * bytes[j + 1] + bytes[j + 2]) / 4);
        bytes[j] = shade;
        counts[shade]++;
      }
      const level = (percent: number) => {
        let target = (bytes.length * percent) / 4;
        for (let i = 0; i < 256; i++) {
          target -= counts[i];
          if (target <= 0) return i;
        }
        return 255;
      };
      const dark = level(0.02),
        light = level(0.95);
      const gain = Math.min(2.1, 236 / Math.max(1, light - dark));
      for (let j = 0; j < bytes.length; j += 4) {
        bytes[j] = bytes[j + 1] = bytes[j + 2] = (bytes[j] - light) * gain + 249;
      }
    }
    if (split !== null) {
      // Separate the two printed halves without discarding any pixels.
      ctx.putImageData(patch, x + 4, y + 27, 0, 0, patch.width, split);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(x + 4, y + 27 + split, patch.width, 12);
      ctx.putImageData(patch, x + 4, y + 39, 0, split, patch.width, patch.height - split);
    } else if (improveContrast) ctx.putImageData(patch, x + 4, y + 27);
  });
  return canvas.toDataURL("image/jpeg", 0.97);
}
