import { ConvexClient, ConvexHttpClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { Base64, ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { answerLetter, editAnswer, markClue } from "./answer";
import type { Puzzle } from "./puzzle";

export type Player = {
  id: string;
  name: string;
  color: number;
  cell: number | null;
};

export type Room = {
  code: string;
  puzzle: Puzzle;
  letters: Record<number, string>;
  players: Player[];
  tentative: number[];
};

export type Session = {
  readonly id: string;
  readonly photoKeys: string[];
  loadPhotos: (keys: string[]) => Promise<Record<string, string>>;
  write: (cell: number, value: string) => Promise<void>;
  setTentative: (clue: number, tentative: boolean) => Promise<void>;
  cursor: (cell: number | null) => void;
  close: () => void;
};

function message(error: unknown) {
  return error instanceof ConvexError && typeof error.data === "string"
    ? error.data
    : "Could not reach the room. Check your connection and try again.";
}

export function activeRooms(url: string, codes: string[]) {
  return new ConvexHttpClient(url).query(api.rooms.activeCodes, { codes });
}

export async function createRoom(
  url: string,
  puzzle: Puzzle,
  authenticated?: ConvexHttpClient,
): Promise<string> {
  const client =
    authenticated ??
    new ConvexHttpClient(url, {
      fetch: (resource, options) =>
        fetch(resource, { ...options, signal: AbortSignal.timeout(15_000) }),
    });
  try {
    return await client.mutation(api.rooms.create, { puzzle });
  } catch (error) {
    throw new Error(message(error));
  }
}

// Convex reconnects automatically, but waiting forever on the initial join
// would leave the form stuck if the backend is down.
async function withTimeout<T>(promise: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new Error("Timed out")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

type OpenRoom = NonNullable<FunctionReturnType<typeof api.rooms.open>>;

// Keep photo requests off the ordered WebSocket mutation queue used by edits.
// Each session owns its own downloads, including any groups shared by two clues.
function roomPhotos(url: string, code: string, { puzzle, roomId, groups }: OpenRoom) {
  const loaded = { ...puzzle.sources };
  const photoKeys = [...new Set([...Object.keys(loaded), ...groups.flat()])];
  const pending = new Map<number, Promise<void>>();
  const session = new AbortController();

  async function download(indices: number[]) {
    const request = new AbortController();
    const cancel = () => request.abort();
    session.signal.addEventListener("abort", cancel);
    const timeout = setTimeout(cancel, 15_000);
    try {
      const http = new ConvexHttpClient(url, {
        fetch: (resource, options) => fetch(resource, { ...options, signal: request.signal }),
      });
      const photos = await http.mutation(api.rooms.photos, { code, roomId, groups: indices });
      request.signal.throwIfAborted();
      const additions: Record<string, string> = {};
      for (const index of indices) {
        for (const key of groups[index]) {
          if (loaded[key]) continue;
          const bytes = photos[key];
          if (!bytes?.byteLength) throw new Error("Incomplete photo group");
          additions[key] = "data:image/jpeg;base64," + Base64.fromByteArray(new Uint8Array(bytes));
        }
      }
      Object.assign(loaded, additions);
    } catch {
      throw new Error("Could not load the print. Try again.");
    } finally {
      clearTimeout(timeout);
      session.signal.removeEventListener("abort", cancel);
    }
  }

  async function loadPhotos(keys: string[]) {
    session.signal.throwIfAborted();
    const wanted = new Set(keys);
    const waits = new Set<Promise<void>>();
    const missing: number[] = [];
    groups.forEach((group, index) => {
      if (!group.some((key) => wanted.has(key) && !loaded[key])) return;
      const current = pending.get(index);
      if (current) waits.add(current);
      else missing.push(index);
    });
    if (missing.length) {
      const request = download(missing).finally(() => {
        for (const index of missing) pending.delete(index);
      });
      for (const index of missing) pending.set(index, request);
      waits.add(request);
    }
    await Promise.all(waits);
    session.signal.throwIfAborted();
    return { ...loaded };
  }

  return { photoKeys, loadPhotos, cancel: () => session.abort() };
}

function secret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

// Remember a guest on this browser without treating the visible name as
// an identity. Every tab still gets a separate, short-lived connection token.
function guestIdentity(name: string) {
  const fresh = secret();
  if (typeof window === "undefined") return fresh;
  try {
    const saved = JSON.parse(window.localStorage.getItem("oddbird.guest") ?? "null");
    if (saved?.name === name && /^[0-9a-f]{32}$/.test(saved.key)) return String(saved.key);
    window.localStorage.setItem("oddbird.guest", JSON.stringify({ name, key: fresh }));
  } catch {
    // Private browsing or storage restrictions limit this guest to one visit.
  }
  return fresh;
}

export async function connectRoom(
  url: string,
  code: string,
  name: string,
  onRoom: (room: Room) => void,
  onError: (message: string) => void,
  onRemoved?: () => void,
  authorize?: () => Promise<ConvexHttpClient>,
): Promise<Session> {
  const client = new ConvexClient(url);
  const room = { code: code.trim().toUpperCase() };
  const lease = { ...room, token: secret() };
  const identity = authorize ? { signedIn: true } : { guestKey: guestIdentity(name) };
  let cell: number | null = null;
  let closed = false;
  const pulse = () => client.mutation(api.rooms.pulse, { ...lease, ...identity, name, cell });
  // Only establish an account identity on join or after losing a lease.
  // No JWT refresh or account lookup on each letter or cursor movement.
  let joining: Promise<string> | undefined;
  function rejoin(): Promise<string> {
    if (joining) return joining;
    const request = authorize
      ? authorize().then((http) => {
          if (closed) throw new Error("Room closed");
          return http.mutation(api.rooms.pulse, { ...lease, ...identity, name, cell });
        })
      : pulse();
    joining = request.finally(() => {
      joining = undefined;
    });
    return joining;
  }
  const renewalMs = 20_000;
  let renewAt = Date.now() + renewalMs;
  let opened: OpenRoom;
  let id: string;
  try {
    const [grid, player] = await withTimeout(
      Promise.all([client.query(api.rooms.open, room), rejoin()]),
      15_000,
    );
    if (!grid) throw new ConvexError("Room not found. Check the code and try again.");
    opened = grid;
    id = player;
  } catch (error) {
    closed = true;
    await client.close();
    throw new Error(message(error));
  }

  const { puzzle } = opened;
  const photos = roomPhotos(url, room.code, opened);
  let players: Player[] | undefined;
  let letters: Room["letters"] | undefined;
  let tentative: number[] = [];
  function publish() {
    if (!closed && letters && players) onRoom({ ...room, puzzle, letters, players, tentative });
  }
  function report(error: unknown) {
    if (!closed) onError(message(error));
  }
  const unwatchLetters = client.onUpdate(
    api.rooms.play,
    room,
    (next) => {
      if (!next) {
        if (!closed) {
          close();
          onRemoved?.();
        }
        return;
      }
      tentative = next.tentative ?? [];
      const updated: Room["letters"] = {};
      next.cells.split(" ").forEach((value, cell) => {
        if (value) updated[cell] = answerLetter(value);
      });
      letters = updated;
      publish();
    },
    report,
  );
  const unwatchPlayers = client.onUpdate(
    api.rooms.players,
    room,
    (rows) => {
      players = rows;
      publish();
    },
    report,
  );

  // Cursor updates renew presence too. Keep one pending pulse and wait until
  // renewal is due unless the cursor has moved since the last send.
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  let sent: number | null = null;
  let updating = false;
  let cached = false;
  async function refresh() {
    clearTimeout(heartbeat);
    if (closed || updating || cached || globalThis.document?.hidden) return;
    const now = Date.now();
    if (sent === cell && now < renewAt) {
      heartbeat = setTimeout(refresh, renewAt - now);
      return;
    }
    updating = true;
    sent = cell;
    renewAt = now + renewalMs;
    try {
      const currentId = await pulse().catch((error) => {
        if (authorize && !closed && error instanceof ConvexError && error.data === "Rejoin account")
          return rejoin();
        throw error;
      });
      // A suspended tab may rejoin with a different ID after its lease expires.
      if (currentId !== id) {
        id = currentId;
        publish();
      }
    } catch (error) {
      report(error);
    } finally {
      updating = false;
      void refresh();
    }
  }
  void refresh();
  globalThis.document?.addEventListener("visibilitychange", refresh);
  globalThis.addEventListener?.("focus", refresh);
  globalThis.addEventListener?.("pagehide", onPageHide);
  globalThis.addEventListener?.("pageshow", onPageShow);

  function onPageHide(event: PageTransitionEvent) {
    if (!event.persisted) return close();
    cached = true;
    clearTimeout(heartbeat);
  }

  function onPageShow() {
    cached = false;
    void refresh();
  }

  function close() {
    if (closed) return;
    closed = true;
    photos.cancel();
    clearTimeout(heartbeat);
    globalThis.document?.removeEventListener("visibilitychange", refresh);
    globalThis.removeEventListener?.("focus", refresh);
    globalThis.removeEventListener?.("pagehide", onPageHide);
    globalThis.removeEventListener?.("pageshow", onPageShow);
    unwatchLetters();
    unwatchPlayers();
    // The server expires this participant if the page exits first.
    void withTimeout(client.mutation(api.rooms.leave, lease), 3_000)
      .catch(() => {})
      .finally(() => client.close());
  }

  // A sleeping device may have missed its lease renewal. The rejected edit
  // never committed, so it is safe to retry once with the same intended value.
  async function edit(send: () => Promise<unknown>) {
    try {
      if (joining) await joining;
      try {
        await send();
      } catch (error) {
        if (closed || !(error instanceof ConvexError) || error.data !== "Rejoin room") throw error;
        id = await rejoin();
        if (!closed) await send();
      }
    } catch (error) {
      throw new Error(message(error));
    }
  }

  return {
    get id() {
      return id;
    },
    photoKeys: photos.photoKeys,
    loadPhotos: photos.loadPhotos,
    write(cell, input) {
      const value = answerLetter(input);
      return edit(() =>
        client.mutation(
          api.rooms.write,
          { ...lease, cell, value },
          {
            optimisticUpdate(store) {
              const current = store.getQuery(api.rooms.play, room);
              if (current) store.setQuery(api.rooms.play, room, editAnswer(current, cell, value));
            },
          },
        ),
      );
    },
    setTentative(clue, tentative) {
      return edit(() =>
        client.mutation(
          api.rooms.setTentative,
          { ...lease, clue, tentative },
          {
            optimisticUpdate(store) {
              const current = store.getQuery(api.rooms.play, room);
              if (current) store.setQuery(api.rooms.play, room, markClue(current, clue, tentative));
            },
          },
        ),
      );
    },
    cursor(next) {
      if (next === cell) return;
      cell = next;
      void refresh();
    },
    close,
  };
}
