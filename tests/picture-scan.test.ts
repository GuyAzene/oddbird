import { createCanvas, loadImage } from "@napi-rs/canvas";
import { readFile } from "node:fs/promises";
import { expect, it } from "vite-plus/test";
import { pictureCells } from "../src/lib/puzzle";
import { scanImage } from "../src/lib/scan";

// Reproduce the missing grid lines without a newspaper or any personal photos.
function board() {
  const ctx = createCanvas(600, 520).getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 600, 520);
  ctx.translate(20, 20);
  ctx.fillStyle = "#3580b4";
  for (let x = 0; x <= 560; x += 80) ctx.fillRect(x - 1, -1, 2, 482);
  for (let y = 0; y <= 480; y += 80) ctx.fillRect(-1, y - 1, 562, 2);
  const texture = ctx.createLinearGradient(0, 0, 140, 0);
  texture.addColorStop(0, "#ffeedd");
  texture.addColorStop(1, "#222222");
  return {
    ctx,
    fill: (col: number, row: number, w: number, h: number, shade?: string) => {
      ctx.save();
      ctx.translate(col * 80, row * 80);
      ctx.fillStyle = shade ?? texture;
      ctx.fillRect(1, 1, w * 80 - 2, h * 80 - 2);
      ctx.restore();
    },
    scan: () => scanImage(ctx.getImageData(0, 0, 600, 520) as ImageData),
  };
}

it("keeps picture arrows attached to the border square they leave", () => {
  const { ctx, fill, scan } = board();
  fill(4, 0, 3, 2);
  fill(0, 3, 2, 3);
  // A straight arrow extending down from the middle of the upper picture.
  ctx.fillRect(439, 160, 2, 10);
  for (let y = 0; y < 10; y++)
    ctx.fillRect(435 + Math.floor(y / 2), 168 + y, 10 - 2 * Math.floor(y / 2), 1);
  // A second arrow leaves that picture to the left and immediately turns down.
  ctx.fillRect(310, 22, 10, 2);
  ctx.fillRect(309, 22, 2, 12);
  for (let y = 0; y < 10; y++)
    ctx.fillRect(305 + Math.floor(y / 2), 32 + y, 10 - 2 * Math.floor(y / 2), 1);
  expect(scan()).toMatchObject({
    rows: 6,
    cols: 7,
    pictures: [
      { cell: 4, rows: 2, cols: 3 },
      { cell: 21, rows: 3, cols: 2 },
    ],
    clueCells: [],
    blocks: [],
    arrows: [
      { cell: 4, start: 3, dir: "down" },
      { cell: 12, start: 19, dir: "down" },
    ],
  });
});

it("distinguishes solid blocks and blank spaces from pictures", () => {
  const { fill, scan } = board();
  fill(0, 0, 2, 2, "black");
  fill(4, 4, 3, 2, "white");
  const result = scan();
  expect(result?.pictures ?? []).toEqual([]);
  expect(result?.blocks).toEqual([0, 1, 7, 8]);
});

it("ignores missing borders that do not form a rectangle", () => {
  const { fill, scan } = board();
  fill(0, 0, 3, 1);
  fill(0, 0, 1, 3);
  const result = scan();
  expect(result?.pictures ?? []).toEqual([]);
  expect(result?.rows).toBe(6);
});

// Private fixtures are opt-in. Check geometry only and never call an OCR provider.
for (const { key, rows, cols, origins, arrows } of [
  {
    key: "PICTURE_A",
    rows: 14,
    cols: 14,
    origins: [0, 11],
    arrows: [
      [30, 44, "down"],
      [11, 10, "down"],
    ],
  },
  {
    key: "PICTURE_B",
    rows: 15,
    cols: 12,
    origins: [5, 153],
    arrows: [
      [30, 42, "down"],
      [177, 176, "left"],
    ],
  },
  {
    key: "PICTURE_C",
    rows: 15,
    cols: 14,
    origins: [11, 70, 109],
    arrows: [
      [25, 24, "left"],
      [99, 113, "down"],
      [138, 152, "left"],
    ],
  },
]) {
  const path = process.env[key];
  it.runIf(!!path)(`finds pictures and all Hebrew answer starts in ${key}`, async () => {
    const image = await loadImage(await readFile(path!));
    const ctx = createCanvas(image.width, image.height).getContext("2d");
    ctx.drawImage(image, 0, 0);
    const result = scanImage(ctx.getImageData(0, 0, image.width, image.height) as ImageData)!;
    const pictures = origins.map((cell) => ({ cell, rows: 3, cols: 3 }));
    expect(result).toMatchObject({ rows, cols, pictures, direction: "rtl", blocks: [] });
    const covered = new Set(pictures.flatMap((pic) => pictureCells(pic, cols)));
    expect(result.clueCells.some((i) => covered.has(i))).toBe(false);
    expect(
      result
        .arrows!.filter((a) => covered.has(a.cell))
        .map(({ cell, start, dir }) => [cell, start, dir]),
    ).toEqual(expect.arrayContaining(arrows));
    // Every horizontal and vertical run in these three grids has exactly one arrow.
    const open = (i: number) =>
      i >= 0 && i < rows * cols && !covered.has(i) && !result.clueCells.includes(i);
    const paths: string[] = [];
    for (let i = 0; i < rows * cols; i++) {
      if (!open(i)) continue;
      if ((i % cols === cols - 1 || !open(i + 1)) && i % cols > 0 && open(i - 1))
        paths.push(i + "left");
      if (!open(i - cols) && open(i + cols)) paths.push(i + "down");
    }
    expect(result.arrows!.map((a) => a.start + a.dir).sort()).toEqual(paths.sort());
  });
}
