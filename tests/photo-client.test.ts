import { getFunctionName } from "convex/server";
import { convexToJson } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { connectRoom, openEditor, type Session } from "../src/lib/realtime";

// Exercise the actual Convex HTTP encoding and cancellation without network I/O.
const live = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn().mockResolvedValue("player"),
  onUpdate: vi.fn().mockReturnValue(() => {}),
  close: vi.fn(),
}));
vi.mock("convex/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/browser")>()),
  ConvexClient: class {
    constructor() {
      return live;
    }
  },
}));

const preview = { "0": "data:image/jpeg;base64,/9j/2Q==" };
const board = {
  puzzle: { rows: 1, cols: 3, blocks: [], clues: [], title: "Puzzle", sources: preview },
  roomId: "room-id",
  puzzleId: "puzzle-id",
  revision: 2,
  groups: [["2", "3"], ["4"], ["page"]],
};
const http = vi.fn<typeof fetch>();
const publish = vi.fn();
const report = vi.fn();
let session: Session;

function jpeg(key: string) {
  return Uint8Array.from([255, 216, 255, key.charCodeAt(0), 255, 217]);
}

function uri(key: string) {
  return "data:image/jpeg;base64," + btoa(String.fromCharCode(...jpeg(key)));
}

function response(...keys: string[]) {
  const photos = Object.fromEntries(keys.map((key) => [key, jpeg(key).buffer]));
  return Response.json({ status: "success", value: convexToJson(photos) });
}

function stall() {
  http.mockImplementationOnce(
    (_, options) =>
      new Promise<Response>((_, reject) => {
        options!.signal!.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal("fetch", http);
  live.query.mockResolvedValue(board);
  session = await connectRoom("https://test.convex.cloud", "abcdef", "חן", publish, report);
});

afterEach(async () => {
  session.close();
  await vi.advanceTimersByTimeAsync(0);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("opens the preview only and fetches overlapping photo groups once without blocking live edits", async () => {
  expect(getFunctionName(live.query.mock.calls[0][0])).toBe("rooms:open");
  for (const [ref, , update] of live.onUpdate.mock.calls) {
    if (getFunctionName(ref) === "rooms:play") update({ cells: "" });
    if (getFunctionName(ref) === "rooms:players") update([]);
  }
  expect(session.photoKeys).toEqual(["0", "2", "3", "4", "page"]);
  expect(await session.loadPhotos(["0", "99"])).toEqual(preview);
  expect(http).not.toHaveBeenCalled();
  let release!: (value: Response) => void;
  http.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
  http.mockResolvedValueOnce(response("4", "page"));
  const clue = session.loadPhotos(["2"]);
  const full = session.loadPhotos(session.photoKeys);
  const also = session.loadPhotos(["3", "4", "4"]);
  const bodies = http.mock.calls.map(([, options]) =>
    typeof options?.body === "string" ? JSON.parse(options.body) : null,
  );
  expect(bodies).toMatchObject([
    { path: "rooms:photos", args: [{ code: "ABCDEF", roomId: "room-id", groups: [0] }] },
    { path: "rooms:photos", args: [{ code: "ABCDEF", roomId: "room-id", groups: [1, 2] }] },
  ]);
  await Promise.all([session.write(1, "א"), session.write(5, "ב")]);
  expect(live.mutation.mock.calls.map(([ref]) => getFunctionName(ref))).toEqual([
    "rooms:pulse",
    "rooms:write",
    "rooms:write",
  ]);
  release(response("2", "3"));
  await Promise.all([clue, also]);
  const all = await full;
  expect(all).toEqual({
    ...preview,
    "2": uri("2"),
    "3": uri("3"),
    "4": uri("4"),
    page: uri("page"),
  });
  expect(await session.loadPhotos(["2"])).toEqual(all);
  expect(http).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenCalledOnce();
  expect(publish.mock.calls[0][0].puzzle.sources).toEqual({ "0": preview["0"] });
});

it("allows a retry after a timeout or incomplete response without disrupting the room", async () => {
  stall();
  const failure = expect(session.loadPhotos(["2"])).rejects.toThrow(/try again/i);
  await vi.advanceTimersByTimeAsync(15_000);
  await failure;
  expect(http.mock.calls[0][1]?.signal?.aborted).toBe(true);
  http.mockResolvedValueOnce(response("2"));
  await expect(session.loadPhotos(["3"])).rejects.toThrow(/try again/i);
  http.mockResolvedValueOnce(response("2", "3"));
  expect(await session.loadPhotos(["2"])).toEqual({
    ...preview,
    "2": uri("2"),
    "3": uri("3"),
  });
  expect(http).toHaveBeenCalledTimes(3);
  expect(report).not.toHaveBeenCalled();
});

it("does not reuse images when reopening the same room", async () => {
  http.mockResolvedValueOnce(response("4"));
  expect(await session.loadPhotos(["4"])).toEqual({ ...preview, "4": uri("4") });
  session.close();
  session = await connectRoom("https://test.convex.cloud", "ABCDEF", "חן", publish, report);
  expect(await session.loadPhotos([])).toEqual(preview);
  http.mockResolvedValueOnce(response("4"));
  expect(await session.loadPhotos(["4"])).toEqual({ ...preview, "4": uri("4") });
  expect(http).toHaveBeenCalledTimes(2);
});

it("cancels all pending photo requests when closing and rejects later requests", async () => {
  stall();
  stall();
  const a = session.loadPhotos(["4"]);
  const b = session.loadPhotos(["page"]);
  session.close();
  await expect(a).rejects.toThrow();
  await expect(b).rejects.toThrow();
  await expect(session.loadPhotos(["2"])).rejects.toThrow();
  expect(http).toHaveBeenCalledTimes(2);
  for (const [, options] of http.mock.calls) expect(options?.signal?.aborted).toBe(true);
});

it("reads the library editor without joining or eagerly loading photos", async () => {
  const controller = new AbortController();
  http.mockResolvedValueOnce(Response.json({ status: "success", value: convexToJson(board) }));
  const source = await openEditor("https://test.convex.cloud", "ABCDEF", controller.signal);
  expect(source).toMatchObject({ puzzle: board.puzzle, roomId: board.roomId });
  expect(await source.loadPhotos(["0"])).toEqual(preview);
  expect(http).toHaveBeenCalledOnce();
  const body = http.mock.calls[0][1]?.body;
  expect(typeof body === "string" ? JSON.parse(body) : null).toMatchObject({
    path: "rooms:open",
    args: [{ code: "ABCDEF" }],
  });
  expect(live.mutation).toHaveBeenCalledOnce(); // only the existing session's pulse
  stall();
  const pending = source.loadPhotos(["4"]);
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(http.mock.calls[1][1]?.signal?.aborted).toBe(true);
});

it("reloads only newer text, retaining letters, flags and print groups through racing edits", async () => {
  const subscriptions = new Map(
    live.onUpdate.mock.calls.map(([ref, , update]) => [getFunctionName(ref), update]),
  );
  const revision = subscriptions.get("rooms:revision");
  const play = subscriptions.get("rooms:play");
  const players = subscriptions.get("rooms:players");
  revision(2);
  revision(1);
  players([]);
  play({ cells: " A" });
  play({ cells: " A B", tentative: [1] });
  expect(live.query).toHaveBeenCalledOnce();
  http.mockResolvedValueOnce(response("4"));
  await session.loadPhotos(["4"]);

  let release!: (value: typeof board) => void;
  live.query.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
  revision(3);
  const changed = {
    ...board,
    revision: 4,
    puzzle: { ...board.puzzle, title: "Corrected", clues: [{ text: "Corrected clue" }] },
  };
  live.query.mockResolvedValueOnce(changed);
  revision(4);
  await vi.advanceTimersByTimeAsync(0);
  release({ ...board, revision: 3 });
  await vi.advanceTimersByTimeAsync(0);
  expect(publish.mock.lastCall?.[0]).toMatchObject({
    letters: { 1: "A", 2: "B" },
    tentative: [1],
    puzzle: changed.puzzle,
  });
  expect(await session.loadPhotos(["4"])).toMatchObject({ "4": uri("4") });
  expect(http).toHaveBeenCalledOnce();
  live.query.mockResolvedValueOnce({ ...board, revision: 5, roomId: "reused-code" });
  revision(5);
  await vi.advanceTimersByTimeAsync(0);
  expect(publish).toHaveBeenCalledTimes(3);
  session.close();
  revision(6);
  expect(live.query).toHaveBeenCalledTimes(4);
  expect(report).not.toHaveBeenCalled();
});
