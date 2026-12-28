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
  onUpdate: vi.fn().mockImplementation(() => vi.fn()),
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
const publish = vi.fn();
const removed = vi.fn();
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
  session = await connectRoom("local", "ABCDEF", "חן", publish, report, removed);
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
  await vi.advanceTimersByTimeAsync(28_999);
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
  await vi.advanceTimersByTimeAsync(30_000);
  expect(calls("pulse")).toHaveLength(3);
});

it("sends only two renewals per idle minute while visible", async () => {
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
  expect(calls("pulse")).toHaveLength(1 + 120);
  visibility(true);
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
  expect(calls("pulse")).toHaveLength(1 + 120);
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
  await vi.advanceTimersByTimeAsync(34_999);
  expect(report).toHaveBeenCalledOnce();
  expect(calls("pulse")).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(calls("pulse")).toHaveLength(3);
});

async function signIn(onPresenceError?: (message: string) => void) {
  session.close();
  await vi.advanceTimersByTimeAsync(0);
  vi.clearAllMocks();
  const mutation = vi.fn().mockResolvedValue("player");
  const authorize = vi.fn<(signal: AbortSignal) => Promise<ConvexHttpClient>>(
    async () => ({ mutation }) as unknown as ConvexHttpClient,
  );
  session = await connectRoom(
    "local",
    "ABCDEF",
    "חן",
    publish,
    report,
    removed,
    authorize,
    onPresenceError,
  );
  return { authorize, mutation };
}

it("pins the opened room and uses one authenticated pulse after a long sleep", async () => {
  const { authorize, mutation } = await signIn();
  expect(authorize).toHaveBeenCalledOnce();
  const lease = mutation.mock.calls[0][1];
  expect(lease).toMatchObject({ signedIn: true, name: "חן", code: "ABCDEF" });
  expect(lease).not.toHaveProperty("guestKey");
  await session.write(1, "א");
  await session.setTentative(0, true);
  session.cursor(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("pulse")).toEqual([{ ...lease, roomId: "room", cell: 2 }]);
  expect(calls("setTentative")[0]).toMatchObject({ roomId: "room", tentative: true });
  const [, key] = client.onUpdate.mock.calls[0];
  expect(key).toEqual({ code: "ABCDEF", roomId: "room" });
  for (const [, , options] of client.mutation.mock.calls.slice(0, 2)) {
    const getQuery = vi.fn().mockReturnValue({ cells: "" });
    const setQuery = vi.fn();
    options.optimisticUpdate({ getQuery, setQuery });
    expect(getQuery.mock.calls[0][1]).toEqual(key);
    expect(setQuery.mock.calls[0][1]).toEqual(key);
  }
  expect(authorize).toHaveBeenCalledOnce();

  visibility(true);
  await vi.advanceTimersByTimeAsync(60_000);
  visibility(false);
  page.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(calls("pulse")).toHaveLength(1);
  expect(mutation.mock.calls[1][1]).toEqual({ ...lease, roomId: "room", cell: 2 });
  await session.write(2, "ב");
  expect(calls("write")).toHaveLength(2);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(report).not.toHaveBeenCalled();
});

it("still recovers when the server revokes a lease before its local deadline", async () => {
  const { authorize, mutation } = await signIn();
  const { token } = mutation.mock.calls[0][1];
  client.mutation.mockRejectedValueOnce(new ConvexError("Rejoin account"));
  session.cursor(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(mutation.mock.calls[1][1]).toMatchObject({ token, roomId: "room", cell: 2 });
  client.mutation.mockRejectedValueOnce(new ConvexError("Rejoin room"));
  await session.write(2, "ב");
  expect(authorize).toHaveBeenCalledTimes(3);
  expect(calls("write")).toEqual(
    Array(2).fill({ code: "ABCDEF", roomId: "room", token, cell: 2, value: "ב" }),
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

it.each(["letter", "tentative"])(
  "authenticates before the first %s after sleep and shares the rejoin",
  async (first) => {
    const { authorize, mutation } = await signIn();
    // The OS can suspend a visible tab without any visibility or focus event.
    vi.setSystemTime(Date.now() + 45_000);
    let release!: (id: string) => void;
    mutation.mockReturnValueOnce(new Promise<string>((done) => (release = done)));
    const a = first === "letter" ? session.write(0, "א") : session.setTentative(0, true);
    session.cursor(1);
    page.dispatchEvent(new Event("focus"));
    const b = session.write(1, "ב");
    await vi.advanceTimersByTimeAsync(0);
    expect(authorize).toHaveBeenCalledTimes(2);
    expect(mutation.mock.calls[1][1]).toMatchObject({ cell: 1, roomId: "room" });
    expect(client.mutation).not.toHaveBeenCalled();
    session.cursor(2);
    client.mutation.mockResolvedValueOnce("new-id");
    release("new-id");
    await Promise.all([a, b]);
    expect(session.id).toBe("new-id");
    expect(calls("pulse").map((p) => p.cell)).toEqual([2]);
    expect(calls("write").map((w) => w.value)).toEqual(first === "letter" ? ["א", "ב"] : ["ב"]);
    expect(calls("setTentative")).toHaveLength(first === "tentative" ? 1 : 0);
    expect(report).not.toHaveBeenCalled();
  },
);

it("dates the lease from the send time of the last successful pulse", async () => {
  const { authorize } = await signIn();
  await vi.advanceTimersByTimeAsync(10_000);
  const release = holdPulse();
  session.cursor(2);
  visibility(true);
  await vi.advanceTimersByTimeAsync(15_000);
  release("player");
  await vi.advanceTimersByTimeAsync(29_999);
  await session.write(1, "א");
  expect(authorize).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  visibility(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(calls("pulse")).toHaveLength(1);
});

it("does not let a failed pulse extend the lease and clears only presence errors on recovery", async () => {
  const presence = vi.fn();
  const { authorize } = await signIn(presence);
  client.mutation.mockRejectedValueOnce(new ConvexError("offline"));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(presence.mock.calls).toEqual([["offline"]]);
  visibility(true);
  await vi.advanceTimersByTimeAsync(15_000);
  visibility(false);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(presence.mock.calls).toEqual([["offline"], [""]]);
  expect(report).not.toHaveBeenCalled();
});

it("resumes even with a suspended socket pulse and ignores its obsolete response", async () => {
  const { authorize, mutation } = await signIn();
  const release = holdPulse();
  session.cursor(1);
  visibility(true);
  await vi.advanceTimersByTimeAsync(50_000);
  mutation.mockResolvedValueOnce("fresh");
  visibility(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(session.id).toBe("fresh");
  release("old");
  await vi.advanceTimersByTimeAsync(0);
  expect(session.id).toBe("fresh");
  await session.write(1, "ב");
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(calls("pulse")).toHaveLength(1);
  expect(report).not.toHaveBeenCalled();
});

it("stops a pending rejoin on close without replaying queued edits", async () => {
  const { authorize, mutation } = await signIn();
  let release!: (value: ConvexHttpClient) => void;
  authorize.mockReturnValueOnce(new Promise<ConvexHttpClient>((done) => (release = done)));
  vi.setSystemTime(Date.now() + 60_000);
  const write = session.write(1, "א");
  session.close();
  release({ mutation } as unknown as ConvexHttpClient);
  await write;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mutation).toHaveBeenCalledOnce();
  expect(calls("write")).toHaveLength(0);
  expect(calls("pulse")).toHaveLength(0);
  expect(calls("leave")).toHaveLength(1);
  expect(report).not.toHaveBeenCalled();
});

it("suspends both streams, drops detached callbacks and replaces the board only with a fresh pair", async () => {
  const [[, , letters, letterError], [, , players, playerError]] = client.onUpdate.mock.calls;
  letters({ cells: "א ב", tentative: [1] });
  players([{ id: "player" }]);
  expect(publish).toHaveBeenCalledOnce();
  visibility(true);
  visibility(true);
  page.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
  visibility(false);
  page.dispatchEvent(new Event("focus"));
  expect(client.onUpdate).toHaveBeenCalledTimes(2);
  for (const stop of client.onUpdate.mock.results) expect(stop.value).toHaveBeenCalledOnce();
  letters(null);
  playerError(new Error("stale"));
  page.dispatchEvent(new Event("pageshow"));
  page.dispatchEvent(new Event("pageshow"));
  page.dispatchEvent(new Event("focus"));
  expect(client.onUpdate).toHaveBeenCalledTimes(4);
  const [[, , newLetters], [, , newPlayers]] = client.onUpdate.mock.calls.slice(2);
  newPlayers([{ id: "new" }]);
  players([]);
  letters({ cells: "stale" });
  letters(null);
  letterError(new Error("stale"));
  expect(removed).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
  expect(publish).toHaveBeenCalledOnce();
  newLetters({ cells: "ב" });
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ letters: { 0: "ב" }, players: [{ id: "new" }], tentative: [] }),
  );
  newLetters(null);
  newPlayers([]);
  newLetters(null);
  visibility(false);
  page.dispatchEvent(new Event("pageshow"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(removed).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledTimes(2);
  expect(client.onUpdate).toHaveBeenCalledTimes(4);
  for (const stop of client.onUpdate.mock.results) expect(stop.value).toHaveBeenCalledOnce();
  expect(calls("pulse")).toHaveLength(1);
  expect(calls("leave")).toHaveLength(1);
});

it("does not subscribe an initially hidden room until both visibility and BFCache allow it", async () => {
  visibility(true);
  await signIn();
  page.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
  page.dispatchEvent(new Event("pageshow"));
  page.dispatchEvent(new Event("focus"));
  expect(client.onUpdate).not.toHaveBeenCalled();
  visibility(false);
  expect(client.onUpdate).toHaveBeenCalledTimes(2);
  visibility(true);
  session.close();
  visibility(false);
  expect(client.onUpdate).toHaveBeenCalledTimes(2);
  for (const stop of client.onUpdate.mock.results) expect(stop.value).toHaveBeenCalledOnce();
});

it("backs off after rejected credentials even when the cursor changed while hidden", async () => {
  const presence = vi.fn();
  const { authorize } = await signIn(presence);
  visibility(true);
  session.cursor(2);
  await vi.advanceTimersByTimeAsync(60_000);
  authorize.mockRejectedValueOnce(new ConvexError("session expired"));
  visibility(false);
  await vi.advanceTimersByTimeAsync(19_999);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(presence.mock.calls).toEqual([["session expired"]]);
  await vi.advanceTimersByTimeAsync(1);
  expect(authorize).toHaveBeenCalledTimes(3);
  expect(presence.mock.calls).toEqual([["session expired"], [""]]);
  expect(calls("pulse")).toHaveLength(0);
});

it.each(["token", "pulse"])(
  "bounds a stalled authenticated %s and drops the blocked edit",
  async (stage) => {
    const { authorize, mutation } = await signIn();
    vi.setSystemTime(Date.now() + 60_000);
    authorize.mockImplementationOnce(async (signal) => {
      const hang = () =>
        new Promise<never>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      if (stage === "token") return hang();
      return { mutation: hang } as unknown as ConvexHttpClient;
    });
    const edit = expect(session.write(1, "א")).rejects.toThrow("Could not reach");
    await vi.advanceTimersByTimeAsync(12_000);
    await edit;
    expect(calls("write")).toEqual([]);
    await session.write(2, "ב");
    expect(mutation).toHaveBeenCalledTimes(2);
    expect(calls("write").map((edit) => edit.value)).toEqual(["ב"]);
  },
);

it("remembers a server-side revocation across a failed rejoin", async () => {
  const { authorize } = await signIn();
  client.mutation.mockRejectedValueOnce(new ConvexError("Rejoin account"));
  authorize.mockRejectedValueOnce(new ConvexError("session expired"));
  session.cursor(1);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(authorize).toHaveBeenCalledTimes(3);
  expect(calls("pulse")).toHaveLength(1);
  expect(report.mock.calls).toEqual([["session expired"]]);
});

it("leaves after an in-flight HTTP pulse so a late rejoin cannot recreate the player", async () => {
  const { mutation } = await signIn();
  let release!: (id: string) => void;
  mutation.mockReturnValueOnce(new Promise<string>((done) => (release = done)));
  vi.setSystemTime(Date.now() + 60_000);
  const edit = session.setTentative(1, true);
  await vi.advanceTimersByTimeAsync(0);
  expect(mutation).toHaveBeenCalledTimes(2);
  session.close();
  expect(calls("leave")).toHaveLength(0);
  release("late");
  await edit;
  await vi.advanceTimersByTimeAsync(0);
  expect(session.id).toBe("player");
  expect(calls("setTentative")).toHaveLength(0);
  expect(calls("leave")).toHaveLength(1);
  expect(client.close).toHaveBeenCalledOnce();
});
