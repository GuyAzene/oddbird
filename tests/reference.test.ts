import { it, expect, vi } from "vite-plus/test";
import { readFile } from "node:fs/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { sample } from "./fixtures/newspaper";
import { hasNewspaperCredit } from "../src/lib/sources";
import { scanImage } from "../src/lib/scan";

it("does not credit another puzzle with the same grid", async () => {
  expect(await hasNewspaperCredit(sample)).toBe(false);
});

it("uses only the ordered clue text for a matching byline, even after a rename", async () => {
  // Stand in for the known digest without publishing the newspaper text.
  const match = "1fc0afe453dddfd44edf4e250754f367493e6cc7a1300a33176fc8e6718f03d3";
  const digest = vi
    .spyOn(crypto.subtle, "digest")
    .mockResolvedValueOnce(Uint8Array.from(Buffer.from(match, "hex")).buffer);
  try {
    expect(await hasNewspaperCredit({ ...sample, title: "Friday" })).toBe(true);
    const bytes = new TextEncoder().encode(JSON.stringify(sample.clues.map((c) => c.text)));
    expect(digest).toHaveBeenCalledWith("SHA-256", bytes.buffer);
  } finally {
    digest.mockRestore();
  }
});

const transcript = process.env.REFERENCE_HEBREW;
it.runIf(!!transcript)("matches the private transcript until a clue is edited", async () => {
  const puzzle = structuredClone(sample);
  puzzle.title = "Friday";
  const texts: string[] = JSON.parse(await readFile(transcript!, "utf8"));
  expect(texts).toHaveLength(puzzle.clues.length);
  puzzle.clues.forEach((clue, i) => (clue.text = texts[i]));
  expect(await hasNewspaperCredit(puzzle)).toBe(true);
  puzzle.clues[0].text += "?";
  expect(await hasNewspaperCredit(puzzle)).toBe(false);
});

// Both original attachments stay outside git.
for (const [name, path] of [
  ["screen", process.env.REFERENCE_SCREEN],
  ["print", process.env.REFERENCE_PRINT],
] as const) {
  it.runIf(!!path)("detects every clue cell and arrow in the " + name + " reference", async () => {
    const bytes = await readFile(path!);
    const image = await loadImage(bytes);
    const cells = Array.from(new Set(sample.clues.map((c) => c.cell)));
    const arrows = sample.clues.map(({ cell, start, dir }) => ({ cell, start, dir }));
    for (const longest of [2200, 1024]) {
      const s = Math.min(1, longest / Math.max(image.width, image.height));
      const ctx = createCanvas(
        Math.round(image.width * s),
        Math.round(image.height * s),
      ).getContext("2d");
      ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
      const scan = scanImage(
        ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height) as ImageData,
      );
      expect(scan).toMatchObject({ rows: 21, cols: 16, direction: "rtl", blocks: [] });
      expect(scan?.clueCells).toEqual(cells);
      expect(scan?.arrows).toEqual(arrows);
    }
  });
}
