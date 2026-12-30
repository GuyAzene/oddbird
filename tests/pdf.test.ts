import { createCanvas, PDFDocument, type SKRSContext2D } from "@napi-rs/canvas";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { isPdf, openPdf, renderPage } from "../src/lib/pdf";
import { maxUploadBytes, scanEdge } from "../src/lib/reader";
import { scanImage } from "../src/lib/scan";

afterEach(() => vi.unstubAllGlobals());

it("recognizes PDFs even when a mobile picker omits the MIME type or extension", () => {
  expect(isPdf(new File([], "puzzle.PDF"))).toBe(true);
  expect(isPdf(new File([], "paper", { type: "application/pdf" }))).toBe(true);
  expect(isPdf(new File([], "paper.pdf.jpg", { type: "image/jpeg" }))).toBe(false);
});

it("rejects oversized, empty and cancelled PDFs before reading their bytes", async () => {
  const file = new File([], "paper.pdf");
  const controller = new AbortController();
  const read = vi.spyOn(file, "arrayBuffer");
  await expect(openPdf(file, controller.signal)).rejects.toThrow("empty");
  const size = vi.spyOn(file, "size", "get").mockReturnValue(maxUploadBytes + 1);
  await expect(openPdf(file, controller.signal)).rejects.toThrow("30 MB");
  size.mockReturnValue(maxUploadBytes);
  controller.abort();
  await expect(openPdf(file, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(read).not.toHaveBeenCalled();
});

it("renders a vector grid and a full-page scan at their intended resolutions", async () => {
  const pages = new PDFDocument();
  const lines = pages.beginPage(400, 400);
  for (let i = 40; i <= 360; i += 80) {
    lines.fillRect(i, 40, 2, 322);
    lines.fillRect(40, i, 322, 2);
  }
  pages.endPage();
  const image = createCanvas(480, 480);
  image.getContext("2d").fillRect(0, 0, 480, 480);
  const raster = pages.beginPage(400, 400) as SKRSContext2D;
  raster.drawImage(image, 0, 0, 400, 400);
  pages.endPage();
  const task = getDocument({ data: new Uint8Array(pages.close()) });
  try {
    const pdf = { document: await task.promise, ops: OPS };
    vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
    const controller = new AbortController();
    const scan = await renderPage(pdf, 2, controller.signal);
    expect([scan.width, scan.height]).toEqual([480, 480]);
    expect(scan.getContext("2d")!.getImageData(0, 0, 1, 1).data[0]).toBe(0);
    const vector = await renderPage(pdf, 1, controller.signal);
    expect([vector.width, vector.height]).toEqual([scanEdge, scanEdge]);
    const pixels = vector.getContext("2d")!.getImageData(0, 0, vector.width, vector.height);
    expect(scanImage(pixels)).toMatchObject({ rows: 4, cols: 4, blocks: [] });
    controller.abort();
    await expect(renderPage(pdf, 2, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  } finally {
    await task.destroy();
  }
});
