import { cellBounds, type ScanResult } from "./scan";
import type { Puzzle } from "./puzzle";

async function sha256(data: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

// Attribute existing rooms without including the transcript in public assets.
// This fingerprint only controls the byline. It never verifies an upload.
export async function hasNewspaperCredit(p: Puzzle) {
  if (!crypto.subtle || p.rows !== 21 || p.cols !== 16 || p.clues.length !== 96) return false;
  const text = JSON.stringify(p.clues.map((clue) => clue.text));
  return (
    (await sha256(new TextEncoder().encode(text).buffer)) ===
    "1fc0afe453dddfd44edf4e250754f367493e6cc7a1300a33176fc8e6718f03d3"
  );
}

// The printed arrowhead lives just outside the box that contains the clue.
// Keep this extra border during review, but only store the box in the room.
export function contextCrop(source: HTMLCanvasElement, scan: ScanResult, cell: number) {
  const area = cellBounds(scan, cell);
  const tile = document.createElement("canvas");
  tile.width = Math.round(area.width * 1.64);
  tile.height = Math.round(area.height * 1.64);
  const ctx = tile.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, tile.width, tile.height);
  ctx.drawImage(
    source,
    Math.round(0.32 * area.width - area.x),
    Math.round(0.32 * area.height - area.y),
  );
  return tile.toDataURL("image/png");
}

// Keep the printed source available to every player alongside the text.
// Bound the upload and the largest possible Print request, including Base64.
export function sourcesFor(source: HTMLCanvasElement, scan: ScanResult | null, p: Puzzle) {
  const tile = document.createElement("canvas");
  const ctx = tile.getContext("2d")!;
  for (const scale of [1, 0.8, 0.6, 0.45, 0.3]) {
    const sources: Record<string, string> = {};
    let bytes = 0;
    if (scan && p.kind === "arrowword" && p.rows === scan.rows && p.cols === scan.cols) {
      for (const id of new Set(p.clues.map((c) => c.cell))) {
        if (id === null) continue;
        const box = cellBounds(scan, id);
        const s = Math.min(1, (scale * 176) / Math.max(box.width, box.height));
        tile.width = Math.round(box.width * s);
        tile.height = Math.round(box.height * s);
        if (tile.width < 30 || tile.height < 30) return undefined;
        ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, tile.width, tile.height);
        sources[id] = tile.toDataURL("image/jpeg", 0.95);
        bytes += sources[id].length;
        if (bytes > 540000) break;
      }
    } else {
      tile.width = source.width * scale;
      tile.height = source.height * scale;
      ctx.drawImage(source, 0, 0, tile.width, tile.height);
      sources.page = tile.toDataURL("image/jpeg", 0.85);
      bytes = sources.page.length;
    }
    if (bytes <= 540000) return sources;
  }
  return undefined;
}
