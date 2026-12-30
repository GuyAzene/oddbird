import type { PDFDocumentProxy, PDFPageProxy, OPS } from "pdfjs-dist";
import { version } from "pdfjs-dist/package.json";
import { maxUploadBytes, scanEdge } from "./reader";

export function isPdf(file: File) {
  // Some mobile file pickers supply no MIME type for downloads.
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

export type OpenPdf = { document: PDFDocumentProxy; ops: typeof OPS };

export async function openPdf(file: File, signal: AbortSignal) {
  if (file.size > maxUploadBytes) throw new Error("Choose a PDF up to 30 MB.");
  if (!file.size) throw new Error("This PDF is empty. Choose another file.");
  signal.throwIfAborted();
  // Load the local reader only after a PDF is picked. The worker takes
  // ownership of the bytes and is torn down when the dialog closes.
  const base = new URL(`/pdfjs/${version}/`, location.origin).href;
  const url = base + "pdf.min.mjs";
  const pdf: typeof import("pdfjs-dist") = await import(/* @vite-ignore */ url).catch(() => {
    throw new Error("Couldn’t load the PDF reader. Check your connection and try again.");
  });
  signal.throwIfAborted();
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  pdf.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
  const task = pdf.getDocument({
    data,
    cMapUrl: base + "cmaps/",
    standardFontDataUrl: base + "standard_fonts/",
    wasmUrl: base + "wasm/",
    iccUrl: base + "iccs/",
    // The scanner needs a readable 2D canvas after the worker goes away.
    disableWorkerRendering: true,
    canvasMaxAreaInBytes: 4 * scanEdge * scanEdge,
    stopAtErrors: true,
  });
  signal.addEventListener("abort", () => void task.destroy().catch(() => {}), { once: true });
  try {
    return { document: await task.promise, ops: pdf.OPS };
  } catch (err) {
    signal.throwIfAborted();
    if (err instanceof pdf.PasswordException)
      throw new Error("This PDF needs a password. Choose an unlocked copy or a screenshot.");
    throw new Error("Couldn’t open this PDF. Try another copy or a screenshot.");
  }
}

// If the whole page is a single scan, preserve its native pixels. Enlarging
// a thin printed rule can turn it into two edges for the grid detector.
async function pagePixels(page: PDFPageProxy, ops: typeof OPS) {
  const { fnArray, argsArray } = await page.getOperatorList();
  const image = fnArray.indexOf(ops.paintImageXObject);
  if (image < 0 || image !== fnArray.lastIndexOf(ops.paintImageXObject)) return scanEdge;
  // PDF writers can surround a scan with a clipping path and graphics state.
  // A painted path or a text layer still needs the full rendering resolution.
  const allowed = [
    ops.save,
    ops.restore,
    ops.dependency,
    ops.transform,
    ops.paintImageXObject,
    ops.clip,
    ops.eoClip,
    ops.setGState,
    ops.setFillRGBColor,
    ops.setStrokeRGBColor,
  ];
  if (
    !fnArray.every(
      (op, i) =>
        allowed.includes(op) || (op === ops.constructPath && argsArray[i][0] === ops.endPath),
    )
  )
    return scanEdge;
  const [, width, height] = argsArray[image] as [string, number, number];
  const [x0, y0, x1, y1] = page.view;
  const ratio = (width * (y1 - y0)) / (height * (x1 - x0));
  return Math.abs(ratio - 1) < 0.002 ? Math.min(scanEdge, Math.max(width, height)) : scanEdge;
}

export async function renderPage(pdf: OpenPdf, number: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const page = await pdf.document.getPage(number);
  try {
    signal.throwIfAborted();
    const pixels = await pagePixels(page, pdf.ops);
    signal.throwIfAborted();
    return await renderCanvas(page, pixels, signal);
  } finally {
    page.cleanup();
  }
}

async function renderCanvas(page: PDFPageProxy, pixels: number, signal: AbortSignal) {
  const original = page.getViewport({ scale: 1 });
  const scale = pixels / Math.max(original.width, original.height);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  if (!canvas.width || !canvas.height) throw new Error("Invalid PDF page size");
  canvas.getContext("2d", { willReadFrequently: true });
  const job = page.render({ canvas, viewport, background: "#fff" });
  const cancel = () => job.cancel();
  signal.addEventListener("abort", cancel);
  try {
    await job.promise;
    signal.throwIfAborted();
    return canvas;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
