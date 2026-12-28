import type { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { connectRoom, type Session } from "../src/lib/realtime";

const client = vi.hoisted(() => ({
  query: vi.fn().mockResolvedValue({
    puzzle: { rows: 1, cols: 3, blocks: [], clues: [], title: "Puzzle" },
    groups: [],
    roomId: "room",
  }),
  mutation: vi.fn().mockResolvedValue("player"),
  onUpdate: vi.fn().mockReturnValue(() => {}),
  close: vi.fn(),
}));
vi.mock("convex/browser", () => ({
  ConvexClient: class {
    constructor() {
      return client;
    }
  },
}));

let page: EventTarget;
let session: Session;
const report = vi.fn();
const calls = (name: string) =>
  client.mutation.mock.calls
    .filter(([ref]) => getFunctionName(ref) === `rooms:${name}`)
    .map(([, args]) => args);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  page = new EventTarget();
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("removeEventListener", page.removeEventListener.bind(page));
  session = await connectRoom("local", "ABCDEF", "חן", vi.fn(), report);
});

afterEach(async () => {
  session.close();
  await vi.advanceTimersByTimeAsync(0);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function visibility(hidden: boolean) {
  Object.assign(document, { hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

function holdPulse() {
  let release!: (id: string) => void;
  client.mutation.mockReturnValueOnce(new Promise<string>((done) => (release = done)));
  return release;
}

it("renews on cursor moves and skips redundant focus and heartbeat calls", async () => {
  await vi.advanceTimersByTimeAsync(14_000);
  session.cursor(2);
  expect(calls("pulse").map((p) => p.cell)).toEqual([null, 2]);
  await vi.advanceTimersByTimeAsync(1_000);
  visibility(true);
  visibility(false);
  page.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(18_999);
  expect(calls("pulse")).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(calls("pulse").map((p) => p.cell)).toEqual([null, 2, 2]);
});

it("stops renewing in a hidden tab and rejoins once with the latest square", async () => {
  visibility(true);
  session.cursor(3);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(calls("pulse")).toHaveLength(1);
  client.mutation.mockResolvedValueOnce("new-player");
  visibility(false);
  await vi.advanceTimersByTimeAsync(0);
  page.dispatchEvent(new Event("focus"));
  expect(calls("pulse")[1]).toMatchObject({ token: calls("pulse")[0].token, cell: 3 });
  expect(session.id).toBe("new-player");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(calls("pulse")).toHaveLength(3);
});

it("catches up once after resuming with an overdue pulse still in flight", async () => {
  const release = holdPulse();
  session.cursor(7);
  visibility(true);
  await vi.advanceTimersByTimeAsync(60_000);
  visibility(false);
  page.dispatchEvent(new Event("focus"));
  expect(calls("pulse")).toHaveLength(2);
  client.mutation.mockResolvedValueOnce("renewed");
  release("player");
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("pulse").map((p) => p.cell)).toEqual([null, 7, 7]);
  expect(session.id).toBe("renewed");
});

it("keeps edits immediate during a slow pulse and respects page suspension and teardown", async () => {
  const release = holdPulse();
  session.cursor(1);
  const first = session.write(1, "א");
  session.cursor(2);
  const second = session.write(2, "ב");
  expect(calls("write").map((edit) => edit.value)).toEqual(["א", "ב"]);
  await Promise.all([first, second]);
  page.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
  release("player");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(calls("pulse")).toHaveLength(2);
  expect(calls("leave")).toHaveLength(0);
  page.dispatchEvent(new Event("pageshow"));
  expect(calls("pulse").map((p) => p.cell)).toEqual([null, 1, 2]);
  page.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: false }));
  await vi.advanceTimersByTimeAsync(60_000);
  page.dispatchEvent(new Event("focus"));
  expect(calls("leave")).toHaveLength(1);
  expect(calls("pulse")).toHaveLength(3);
  expect(client.close).toHaveBeenCalledOnce();
});

it("reports a failed pulse without retrying in a tight loop", async () => {
  client.mutation.mockRejectedValueOnce(new Error("offline"));
  await vi.advanceTimersByTimeAsync(39_999);
  expect(report).toHaveBeenCalledOnce();
  expect(calls("pulse")).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(calls("pulse")).toHaveLength(3);
});

it("verifies accounts on join and lease recovery without fetching a token on every edit", async () => {
  session.close();
  await vi.advanceTimersByTimeAsync(0);
  vi.clearAllMocks();
  const mutation = vi.fn().mockResolvedValue("player");
  const authorize = vi.fn(async () => ({ mutation }) as unknown as ConvexHttpClient);
  session = await connectRoom("local", "ABCDEF", "חן", vi.fn(), report, undefined, authorize);
  expect(authorize).toHaveBeenCalledOnce();
  const lease = mutation.mock.calls[0][1];
  expect(lease).toMatchObject({ signedIn: true, name: "חן", code: "ABCDEF" });
  expect(lease).not.toHaveProperty("guestKey");
  await session.write(1, "א");
  await session.setTentative(0, true);
  session.cursor(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("pulse")).toEqual([{ ...lease, cell: 2 }]);
  expect(authorize).toHaveBeenCalledOnce();

  visibility(true);
  await vi.advanceTimersByTimeAsync(60_000);
  client.mutation.mockRejectedValueOnce(new ConvexError("Rejoin account"));
  visibility(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(mutation.mock.calls[1][1]).toEqual({ ...lease, cell: 2 });
  client.mutation.mockRejectedValueOnce(new ConvexError("Rejoin room"));
  await session.write(2, "ב");
  expect(authorize).toHaveBeenCalledTimes(3);
  expect(calls("write").slice(1)).toEqual(
    Array(2).fill({ code: "ABCDEF", token: lease.token, cell: 2, value: "ב" }),
  );
  expect(report).not.toHaveBeenCalled();
});

it("remembers a guest on this browser but uses separate tab tokens and separates new names", async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => saved.get(key),
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  });
  for (const name of ["Sam", "Sam", "Rosa"]) {
    session.close();
    session = await connectRoom("local", "ABCDEF", name, vi.fn(), report);
  }
  const [first, again, other] = calls("pulse").slice(1);
  expect(first.token).not.toBe(again.token);
  expect(first.guestKey).toEqual(again.guestKey);
  expect(first.guestKey).not.toEqual(other.guestKey);
});

it("detects room removal on the play subscription and releases the device exactly once", async () => {
  session.close();
  await vi.advanceTimersByTimeAsync(0);
  vi.clearAllMocks();
  const removed = vi.fn();
  session = await connectRoom("local", "ABCDEF", "Ari", vi.fn(), report, removed);
  const queries = new Map(
    client.onUpdate.mock.calls.map(([ref, , update]) => [getFunctionName(ref), update]),
  );
  expect([...queries.keys()].sort()).toEqual(["rooms:play", "rooms:players"]);
  queries.get("rooms:play")(null);
  session.close();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(removed).toHaveBeenCalledOnce();
  expect(calls("leave")).toHaveLength(1);
  expect(calls("pulse")).toHaveLength(1);
});
