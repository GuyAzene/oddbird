import { runnerImport } from "vite-plus";
import { createCanvas } from "@napi-rs/canvas";
import { spawnSync } from "node:child_process";
import { recognizeWithOpenRouter } from "../../src/lib/server/vision.ts";
import { clueSheet } from "../../src/lib/sheet.ts";
import { normalizeBlanks } from "../../src/lib/blanks.ts";
import { pageData, segments, contact } from "./page.mjs";
import { labels, structure, score, paired } from "./measure.mjs";

const [page, mode, model = "google/gemini-3.7-flash", size = "24"] = process.argv
  .slice(2)
  .filter((v) => v !== "--paid");
if (
  !["phone", "screen", "english"].includes(page) ||
  !["current", "tiles", "local", "sheet"].includes(mode)
)
  throw Error("Specify phone|screen|english and current|tiles|local|sheet.");
const {
  module: { assemble },
} = await runnerImport("./src/lib/reader.ts", { configFile: false, logLevel: "error" });
const {
  module: { combineReadings },
} = await runnerImport("./research/ocr/legacy.ts", { configFile: false, logLevel: "error" });
const key = process.env.OPENROUTER_API_KEY;
if (mode !== "local" && (!key || !process.argv.includes("--paid")))
  throw Error("Live inference requires --paid and OPENROUTER_API_KEY.");
const limit = Number(process.env.MAX_EDGE || 2200);
// Verify the scoring reference before making any billable requests.
const reference = labels(page);
const data = await pageData(page, limit);
const { source, scan } = data;
const geometry = structure(page, scan);
if (!geometry.ok)
  throw Error("Geometry failed the reference check. Do not score text on this input.");
const requests = [];
const verbose = process.env.SHOW_MISSES === "1";

async function query(image, name, expectedIds) {
  const start = Date.now();
  const { parsed, cost } = await recognizeWithOpenRouter(key, "sheet", image, name);
  const ids = parsed.cells.map((c) => c.id);
  const unexpectedIdCount = ids.length - new Set(ids.filter((id) => expectedIds.includes(id))).size;
  const missingIdCount = expectedIds.filter((id) => !ids.includes(id)).length;
  const countMismatches = parsed.cells.filter((c) => {
    const n = mode === "tiles" ? 1 : scan.arrows.filter((a) => a.cell === c.id).length;
    return c.clues.length !== n;
  }).length;
  requests.push({
    countMismatches,
    model: name,
    ms: Date.now() - start,
    cost,
    ids: ids.length,
    unexpectedIdCount,
    missingIdCount,
    direction: parsed.direction,
  });
  return parsed;
}

function full(name, color = false) {
  const ids = color ? scan.clueCells : [...scan.clueCells].reverse();
  return query(clueSheet(createCanvas(1, 1), source, scan, ids, !color), name, ids);
}
function tesseract({ arrow, crop }) {
  const padded = createCanvas(crop.width + 24, crop.height + 24);
  const ctx = padded.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, padded.width, padded.height);
  ctx.drawImage(crop, 12, 12);
  const lang =
    page === "english"
      ? ["-l", "eng"]
      : ["--tessdata-dir", process.env.HEB_DATA || "output/ocr-lab/tessdata", "-l", "heb"];
  const child = spawnSync(
    "tesseract",
    [
      "stdin",
      "stdout",
      ...lang,
      "--oem",
      "1",
      "--psm",
      "6",
      "-c",
      "load_system_dawg=0",
      "-c",
      "load_freq_dawg=0",
    ],
    { input: padded.toBuffer("image/png") },
  );
  if (child.status !== 0) throw child.error || Error(child.stderr.toString());
  return {
    ...arrow,
    text: child.stdout
      .toString()
      .replace(/\p{Bidi_Control}/gu, "")
      .trim()
      .replace(/\s*\n\s*/g, " "),
  };
}

async function tiles(items) {
  const batch = Number(size);
  if (!Number.isInteger(batch) || batch < 16 || batch > 96)
    throw Error("Choose 16–96 definitions per batch.");
  const groups = Array.from({ length: Math.ceil(items.length / batch) }, (_, i) =>
    items.slice(i * batch, (i + 1) * batch),
  );
  const parts = await Promise.all(
    groups.map(async (group) => {
      const sheet = contact(group, Math.round(Math.sqrt(batch * 0.8)));
      const result = await query(
        sheet.toDataURL("image/jpeg", 0.97),
        model,
        group.map((t) => t.id),
      );
      return group.map(({ id, arrow }) => {
        const hits = result.cells.filter((c) => c.id === id);
        const cell = hits[0];
        return {
          ...arrow,
          text: normalizeBlanks(cell?.clues[0]?.trim() || ""),
          uncertain:
            !!cell?.uncertain ||
            cell?.clues.length !== 1 ||
            hits.length !== 1 ||
            result.direction !== scan.direction,
        };
      });
    }),
  );
  return parts.flat();
}
async function run() {
  if (mode === "current") {
    const [a, b] = await Promise.all([
      full("google/gemini-3.7-flash"),
      full("google/gemini-3.8-flash", true),
    ]);
    const first = assemble(scan, a, "arrowword").clues,
      second = assemble(scan, b, "arrowword").clues;
    const combined = combineReadings(scan, "arrowword", a, b).puzzle.clues;
    return {
      contrast: score(reference, first),
      color: score(reference, second),
      pair: paired(reference, first, second),
      result: score(reference, combined, verbose),
    };
  }
  if (mode === "sheet")
    return {
      result: score(reference, assemble(scan, await full(model), "arrowword").clues, verbose),
    };
  const items = segments(data);
  if (mode === "local") return { result: score(reference, items.map(tesseract), verbose) };
  return { batch: Number(size), result: score(reference, await tiles(items), verbose) };
}
const start = Date.now();
const metrics = await run();
const ms = Date.now() - start;
const cost = requests.every((r) => typeof r.cost === "number")
  ? +requests.reduce((s, r) => s + r.cost, 0).toFixed(7)
  : null;
console.log(
  JSON.stringify({ page, mode, limit, geometry, requests, ms, cost, ...metrics }, null, 2),
);
