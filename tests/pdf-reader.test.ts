import { createCanvas } from "@napi-rs/canvas";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { importPuzzle } from "../src/lib/reader";
import { validScanPart, type ScanPart } from "../src/lib/scanQuota";

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderedPage() {
  const canvas = createCanvas(260, 260);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 260, 260);
  ctx.fillStyle = "black";
  for (const n of [10, 90, 170, 250]) {
    ctx.fillRect(n, 10, 2, 242);
    ctx.fillRect(10, n, 242, 2);
  }
  return canvas as unknown as HTMLCanvasElement;
}

it("reuses the rendered PDF page and a single scan ID through a flagged reread", async () => {
  const page = renderedPage();
  const decode = vi.fn();
  vi.stubGlobal("createImageBitmap", decode);
  const requests: (ScanPart & { image: string })[] = [];
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const request = JSON.parse(options.body as string);
    requests.push(request);
    const clues = [
      ...[1, 4, 5].map((number) => ({
        number,
        dir: "right",
        text: "Across",
        uncertain: number === 1,
      })),
      ...[1, 2, 3].map((number) => ({ number, dir: "down", text: "Down" })),
    ];
    return Response.json({
      direction: "ltr",
      clues: request.review ? [{ number: 1, dir: "right", text: "Rechecked" }] : clues,
    });
  });

  const draft = await importPuzzle(page, vi.fn(), new AbortController().signal, "owner");
  expect(decode).not.toHaveBeenCalled();
  expect(draft.original).toBe(page);
  expect(draft.scan).toMatchObject({ rows: 3, cols: 3 });
  expect(requests).toHaveLength(2);
  expect(requests.every(validScanPart)).toBe(true);
  expect(requests.map((r) => r.image)).toEqual([draft.image, draft.image]);
  expect(requests[0].review).toBeFalsy();
  const scanId = requests[0].scanId;
  expect(requests[1]).toMatchObject({
    scanId,
    review: true,
    targets: [{ index: 1, dir: "right" }],
  });
  expect(draft.request).toMatchObject({ scanId, owner: "owner" });
  expect(draft.autoReview?.alternatives).toEqual({ 0: "Rechecked" });
});

it("sends no page when signed out or already cancelled", async () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const page = renderedPage();
  const controller = new AbortController();
  const read = (owner: string) => importPuzzle(page, vi.fn(), controller.signal, owner);
  await expect(read("")).rejects.toMatchObject({ status: 401 });
  controller.abort();
  await expect(read("owner")).rejects.toMatchObject({ name: "AbortError" });
  expect(request).not.toHaveBeenCalled();
});
