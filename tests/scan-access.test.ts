import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { POST } from "../src/routes/api/read/+server";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("$app/env/public", () => ({ PUBLIC_CONVEX_SITE_URL: "https://app.convex.site" }));
vi.mock("../src/lib/server/ocr", () => ({ puzzleReader: () => ({ read }) }));

const read = vi.fn(async () => ({ parsed: { cells: [] } }));
const convex = vi.fn<typeof fetch>();
const session = "__Secure-better-auth.session_token=example";
const image = "data:image/jpeg;base64," + "abcd".repeat(1024);
const scan = { scanId: crypto.randomUUID(), owner: "reader", mode: "sheet", part: 0, parts: 2 };
const usage = { used: 20, limit: 20, resetAt: Date.UTC(2030, 0, 1) };

beforeEach(() => {
  read.mockClear();
  vi.stubGlobal("fetch", convex.mockReset());
});
afterEach(() => vi.unstubAllGlobals());

type ReadEvent = Parameters<typeof POST>[0];

function submit(change: Record<string, unknown> = {}, cookie = session) {
  const url = new URL("https://oddbird.example/api/read");
  const body = JSON.stringify({ ...scan, image, ...change });
  const request = new Request(url, {
    method: "POST",
    headers: {
      origin: url.origin,
      "content-type": "application/json",
      "content-length": String(body.length),
      authorization: "Bearer untrusted",
      ...(cookie && { cookie }),
    },
    body,
  });
  const setHeaders = vi.fn();
  const event: Pick<ReadEvent, "request" | "url" | "setHeaders" | "getClientAddress"> = {
    request,
    url,
    setHeaders,
    getClientAddress: () => "127.0.0.1",
  };
  return { response: POST(event as ReadEvent), setHeaders };
}

it("sends Convex only the session and a small descriptor for each part of the 20th puzzle", async () => {
  convex.mockImplementation(async () => Response.json(usage));
  for (const [part, cookie] of [session, "better-auth.session_token=local"].entries()) {
    const { response, setHeaders } = submit(
      { part, endpoint: "https://untrusted.example", used: 0 },
      "other=1; " + cookie + "; other=2",
    );
    expect(await (await response).json()).toEqual({ cells: [] });
    expect(setHeaders).toHaveBeenCalledWith({ "cache-control": "private, no-store" });
    expect(setHeaders).toHaveBeenCalledWith({
      "x-scans-used": "20",
      "x-scans-limit": "20",
      "x-scans-reset": String(usage.resetAt),
    });
    const [url, init] = convex.mock.calls[part];
    expect(url).toBe("https://app.convex.site/account/scan");
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      "content-type": "application/json",
      cookie,
    });
    const body = init?.body;
    if (typeof body !== "string") throw new Error("Expected a JSON scan descriptor");
    expect(body.length).toBeLessThan(256);
    expect(JSON.parse(body)).toEqual({ ...scan, part });
    expect(read).toHaveBeenNthCalledWith(part + 1, "sheet", image);
  }
  expect(convex).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(2);
});

it.each(["", "other=1", "better-auth.session_token=", "fake-better-auth.session_token=abc"])(
  "rejects a missing session locally even with an Authorization header (%s)",
  async (cookie) => {
    await expect(submit({}, cookie).response).rejects.toMatchObject({ status: 401 });
    expect(convex).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  },
);

it.each([
  { image: "bad" },
  { image: null },
  { scanId: "bad" },
  { owner: "" },
  { part: 2 },
  { parts: 0 },
  { mode: "detail" },
  { review: "false" },
  { review: true, mode: "crossword", parts: 1 },
  { review: true, mode: "layout", parts: 1, targets: [] },
  { review: true, mode: "layout", parts: 1, targets: [{ index: 1601, dir: "left" }] },
  { review: true, mode: "crossword", parts: 1, targets: [{ index: 1, dir: "outside" }] },
  { review: true, mode: "crossword", parts: 1, targets: [null] },
])("doesn't spend quota or read a malformed submission %j", async (change) => {
  await expect(submit(change).response).rejects.toMatchObject({ status: 400 });
  expect(convex).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it("keeps targeted full-page reread locations out of the Convex quota ledger", async () => {
  convex.mockResolvedValueOnce(Response.json(usage));
  const targets = [{ index: 7, dir: "left" }];
  const { response } = submit({ mode: "crossword", parts: 1, review: true, targets });
  expect((await response).status).toBe(200);
  expect(read).toHaveBeenCalledWith("crossword", image, targets);
  expect(JSON.parse(convex.mock.calls[0][1]?.body as string)).toEqual({
    ...scan,
    mode: "crossword",
    parts: 1,
    review: true,
  });
});

it("continues an authorized scan after a month rolls over", async () => {
  convex.mockResolvedValueOnce(Response.json({ ...usage, used: 0 }));
  const { response, setHeaders } = submit({ part: 1 });
  expect((await response).status).toBe(200);
  expect(setHeaders).toHaveBeenCalledWith(expect.objectContaining({ "x-scans-used": "0" }));
});

it("returns the monthly limit and reset date without reading another puzzle", async () => {
  convex.mockResolvedValueOnce(Response.json(usage, { status: 429 }));
  const { response, setHeaders } = submit();
  const denied = await response;
  expect(denied.status).toBe(429);
  expect(await denied.json()).toEqual({ message: expect.any(String), usage });
  expect(setHeaders).toHaveBeenCalledWith({ "cache-control": "private, no-store" });
  expect(convex).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalled();
});

it.each([
  ["expired session", 401, () => new Response(null, { status: 401 })],
  ["invalid scan", 400, () => new Response(null, { status: 400 })],
  ["replayed part", 409, () => new Response(null, { status: 409 })],
  ["unavailable quota service", 503, () => Response.json(usage, { status: 500 })],
  ["redirect", 503, () => Response.redirect("https://untrusted.example", 307)],
  ["network failure", 503, () => Promise.reject(new Error("offline"))],
  ["unreadable reply", 503, () => new Response("invalid")],
  ["missing usage", 503, () => Response.json({})],
  ["invalid usage", 503, () => Response.json({ ...usage, used: 21 })],
  ["inconsistent quota", 503, () => Response.json({ ...usage, used: 2 }, { status: 429 })],
  ["invalid limit", 503, () => Response.json({ ...usage, limit: 30 })],
] as const)("rejects %s before OCR", async (_, status, reply) => {
  convex.mockImplementationOnce(async () => reply());
  const { response, setHeaders } = submit();
  await expect(response).rejects.toMatchObject({ status });
  expect(setHeaders).toHaveBeenCalledWith({ "cache-control": "private, no-store" });
  expect(convex).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalled();
});
