// Offline perturbations of known captures. These are sensitivity checks, not new puzzles.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { runnerImport } from "vite-plus";
import { pageData } from "./page.mjs";
import { structure } from "./measure.mjs";
import { scanImage } from "../../src/lib/scan.ts";
import { crossword, gridFor } from "../../src/lib/puzzle.ts";
const {
  module: { assemble },
} = await runnerImport("./src/lib/reader.ts", { configFile: false, logLevel: "error" });
const {
  module: { inspect },
} = await runnerImport("./src/lib/proof.ts", { configFile: false, logLevel: "error" });

// Compare all maximal horizontal/vertical open runs to the detected paths.
// Only valid for puzzles where every run >= 2 should have exactly one clue.
function unmatched(p) {
  const blocks = p.blocks.concat([...new Set(p.clues.map((c) => c.cell))]);
  const expected = crossword({ ...p, blocks, clues: [] });
  const paths = (puzzle) =>
    gridFor(puzzle).words.map((w) =>
      w
        .slice()
        .sort((a, b) => a - b)
        .join(","),
    );
  const want = paths(expected);
  const actual = paths(p);
  let extra = 0;
  for (const path of actual) {
    const i = want.indexOf(path);
    if (i < 0) extra++;
    else want.splice(i, 1);
  }
  return { missing: want.length, extra };
}

async function trial(page, canvas, angle = 0, quality = 0) {
  let img = canvas;
  if (quality) img = await loadImage(canvas.toBuffer("image/jpeg", quality));
  const t = (angle * Math.PI) / 180;
  const width = Math.ceil(img.width * Math.cos(t) + img.height * Math.abs(Math.sin(t)));
  const height = Math.ceil(img.height * Math.cos(t) + img.width * Math.abs(Math.sin(t)));
  const ctx = createCanvas(width, height).getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.translate(width / 2, height / 2);
  ctx.rotate(t);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  const scan = scanImage(ctx.getImageData(0, 0, width, height));
  const geometry = structure(page, scan);
  if (!scan || scan.rows > 40 || scan.cols > 40 || !scan.clueCells.length)
    return { ...geometry, route: "other" };
  // Simulate OCR obeying the count printed on each card and providing nonempty text.
  const reading = {
    cells: scan.clueCells.map((id) => ({
      id,
      clues: Array(Math.max(1, scan.arrows.filter((a) => a.cell === id).length)).fill("x"),
    })),
  };
  const p = assemble(scan, reading, "arrowword");
  const readyWithText = inspect(p).ready;
  return { ...geometry, route: "arrowword", readyWithText, ...unmatched(p) };
}

// Deliberately break one association at a time while keeping all remaining
// clue texts nonempty. This measures validation coverage, not the OCR error rate.
function inject(scan) {
  function check(copy) {
    const cells = copy.clueCells.map((id) => ({
      id,
      clues: copy.arrows.filter((a) => a.cell === id).map((_, n) => "slot" + n),
    }));
    const p = assemble(copy, { cells }, "arrowword");
    const { missing, extra } = unmatched(p);
    return { playable: inspect(p).ready, unmatched: !!(missing + extra) };
  }
  const drops = [],
    swaps = [];
  for (const id of scan.clueCells) {
    const positions = scan.arrows.map((a, i) => (a.cell === id ? i : -1)).filter((i) => i >= 0);
    if (positions.length !== 2) continue;
    for (const pos of positions) {
      const arrows = scan.arrows.filter((_, i) => i !== pos);
      drops.push(check({ ...scan, arrows }));
    }
    const [first, second] = positions;
    const arrows = [...scan.arrows];
    [arrows[first], arrows[second]] = [arrows[second], arrows[first]];
    swaps.push(check({ ...scan, arrows }));
  }
  const counts = (arr) => ({
    n: arr.length,
    passed: arr.filter((e) => e.playable).length,
    caughtByPathCheck: arr.filter((e) => e.unmatched).length,
  });
  return { drop: counts(drops), swap: counts(swaps) };
}

const results = {};
for (const page of ["phone", "screen"]) {
  const { source } = await pageData(page);
  const out = { base: await trial(page, source) };
  for (const limit of [1800, 1600, 1280, 1024, 800, 640]) {
    const data = await pageData(page, limit);
    out["edge" + limit] = await trial(page, data.source);
  }
  for (const angle of [-3, -2, -1, -0.5, 0.5, 1, 2, 3])
    out["deg" + angle] = await trial(page, source, angle);
  for (const quality of [85, 60, 40]) out["jpeg" + quality] = await trial(page, source, 0, quality);
  results[page] = out;
}
results.injection = inject((await pageData("phone")).scan);
console.log(JSON.stringify(results, null, 2));
