import { ConvexClient, ConvexHttpClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { Base64, ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { answerLetter, editAnswer, markClue } from "./answer";
import { presenceLifetime } from "./presence";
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
  readonly roomId: OpenRoom["roomId"];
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

export type EditorSource = Pick<Session, "roomId" | "photoKeys" | "loadPhotos"> & {
  puzzle: Puzzle;
};

// Opening the library editor doesn't join the room, start a heartbeat or
// download all the photos. An editor in a room reuses its existing session.
export async function openEditor(
  url: string,
  code: string,
  signal: AbortSignal,
): Promise<EditorSource> {
  const client = new ConvexHttpClient(url, {
    fetch: (resource, options) => fetch(resource, { ...options, signal }),
  });
  const grid = await client.query(api.rooms.open, { code });
  signal.throwIfAborted();
  if (!grid) throw new ConvexError("This puzzle is no longer available.");
  const { photoKeys, loadPhotos, cancel } = roomPhotos(url, code, grid);
  signal.addEventListener("abort", cancel, { once: true });
  return { puzzle: grid.puzzle, roomId: grid.roomId, photoKeys, loadPhotos };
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
  authorize?: (signal: AbortSignal) => Promise<ConvexHttpClient>,
  onPresenceError?: (message: string) => void,
): Promise<Session> {
  const client = new ConvexClient(url);
  const room = { code: code.trim().toUpperCase() };
  const lease = { ...room, token: secret() };
  const identity = authorize ? { signedIn: true } : { guestKey: guestIdentity(name) };
  let cell: number | null = null;
  let closed = false;
  let id = "";
  let opened: OpenRoom;
  let pinned: typeof lease & { roomId?: OpenRoom["roomId"] } = lease;
  let renewAt = 0;
  let expiresAt = 0;
  let sent: number | null = null;
  let failed = false;
  let renewal: { joining: boolean; promise: Promise<void> } | undefined;
  let httpPulse: Promise<unknown> | undefined;
  let watching: ReturnType<typeof watch> | undefined;
  // Leave 15 seconds for a retry within the 45-second lease. Any cursor
  // movement renews immediately and starts the idle interval over again.
  const renewalMs = presenceLifetime - 15_000;
  const expired = () => !!authorize && Date.now() >= expiresAt;

  async function sendPulse(connection: ConvexHttpClient | ConvexClient) {
    if (closed) throw new Error("Room closed");
    const started = Date.now();
    sent = cell;
    const request = connection.mutation(api.rooms.pulse, {
      ...pinned,
      ...identity,
      name,
      cell,
    });
    if (connection !== client) httpPulse = request;
    try {
      return { started, player: await request };
    } finally {
      if (httpPulse === request) httpPulse = undefined;
    }
  }

  async function pulse(joining: boolean) {
    if (!joining || !authorize) return sendPulse(client);
    // A suspended phone may lose either HTTP request. Abort the token fetch
    // and the authenticated pulse together so pending edits cannot hang.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const authenticated = await authorize(controller.signal);
      controller.signal.throwIfAborted();
      return await sendPulse(authenticated);
    } finally {
      clearTimeout(timeout);
    }
  }

  // A signed-in tab needs a fresh token only on entry or after losing its
  // lease. A wake-up and the first edits all wait on the same rejoin.
  function renew(joining: boolean): Promise<void> {
    if (renewal && (!joining || renewal.joining)) return renewal.promise;
    // A server rejection overrides the local estimate even if rejoining fails.
    if (joining) expiresAt = 0;
    const request: Promise<void> = pulse(joining)
      .then(({ started, player }) => {
        // A sleeping socket may reply after a newer authenticated join.
        if (closed || renewal?.promise !== request) return;
        // Count only confirmed renewals, from send time rather than reply time.
        expiresAt = started + presenceLifetime;
        renewAt = started + renewalMs;
        if (failed) {
          failed = false;
          onPresenceError?.("");
        }
        if (id !== player) {
          id = player;
          watching?.publish();
        }
      })
      .catch((error) => {
        if (closed || renewal?.promise !== request) return;
        if (
          !joining &&
          authorize &&
          error instanceof ConvexError &&
          error.data === "Rejoin account"
        )
          return renew(true);
        if (pinned.roomId) {
          // A failed token request may never reach sendPulse's cursor snapshot.
          sent = cell;
          const now = Date.now();
          const retryMs = expiresAt > now && !failed ? 5_000 : 20_000;
          renewAt = Math.min(now + retryMs, expiresAt > now ? expiresAt : Infinity);
          failed = true;
          (onPresenceError ?? onError)(message(error));
        }
        throw error;
      })
      .finally(() => {
        if (renewal?.promise !== request) return;
        renewal = undefined;
        if (pinned.roomId) refresh();
      });
    renewal = { joining, promise: request };
    return request;
  }

  try {
    const [grid] = await withTimeout(
      Promise.all([client.query(api.rooms.open, room), renew(true)]),
      15_000,
    );
    if (!grid) throw new ConvexError("Room not found. Check the code and try again.");
    opened = grid;
    pinned = { ...lease, roomId: grid.roomId };
  } catch (error) {
    closed = true;
    await client.close();
    throw new Error(message(error));
  }

  const photos = roomPhotos(url, room.code, opened);
  const play = { ...room, roomId: opened.roomId };
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  let cached = false;

  // Leave the last board in place until both play queries have reported.
  // Reload the board separately only when the uploader edits its contents.
  function watch() {
    let players: Player[] | undefined;
    let letters: Room["letters"] | undefined;
    let tentative: number[] = [];
    let active = true;
    const publish = () => {
      if (active && letters && players)
        onRoom({ ...room, puzzle: opened.puzzle, letters, players, tentative });
    };
    const report = (error: unknown) => {
      if (active) onError(message(error));
    };
    const unwatchLetters = client.onUpdate(
      api.rooms.play,
      play,
      (next) => {
        if (!active) return;
        if (!next) {
          close();
          onRemoved?.();
          return;
        }
        tentative = next.tentative ?? [];
        const updated: Room["letters"] = {};
        next.cells.split(" ").forEach((value, index) => {
          if (value) updated[index] = answerLetter(value);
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
        if (!active) return;
        players = rows;
        publish();
      },
      report,
    );
    const unwatchRevision = opened.puzzleId
      ? client.onUpdate(
          api.rooms.revision,
          { puzzleId: opened.puzzleId },
          (revision) => {
            if (!active || revision === null || revision <= opened.revision) return;
            void client
              .query(api.rooms.open, room)
              .then((next) => {
                if (
                  !active ||
                  !next ||
                  next.roomId !== opened.roomId ||
                  next.revision < revision ||
                  next.revision <= opened.revision
                )
                  return;
                opened = next;
                publish();
              })
              .catch(report);
          },
          report,
        )
      : undefined;
    return {
      publish,
      stop() {
        active = false;
        unwatchLetters();
        unwatchPlayers();
        unwatchRevision?.();
      },
    };
  }

  function pause() {
    clearTimeout(heartbeat);
    watching?.stop();
    watching = undefined;
  }

  function syncVisibility() {
    if (closed || cached || globalThis.document?.hidden) return pause();
    watching ??= watch();
    refresh();
  }

  // Movement doubles as a heartbeat. Allow an expired signed-in lease to
  // recover over HTTP even if an old socket pulse still hasn't returned.
  function refresh() {
    clearTimeout(heartbeat);
    if (closed || cached || globalThis.document?.hidden) return;
    const rejoin = expired();
    if (renewal && (renewal.joining || !rejoin)) return;
    const now = Date.now();
    if (sent === cell && now < renewAt) {
      heartbeat = setTimeout(refresh, renewAt - now);
      return;
    }
    void renew(rejoin).catch(() => {
      // renew reports the failure and schedules the next attempt.
    });
  }
  syncVisibility();
  globalThis.document?.addEventListener("visibilitychange", syncVisibility);
  globalThis.addEventListener?.("focus", syncVisibility);
  globalThis.addEventListener?.("pagehide", onPageHide);
  globalThis.addEventListener?.("pageshow", onPageShow);

  function onPageHide(event: PageTransitionEvent) {
    if (!event.persisted) return close();
    cached = true;
    pause();
  }

  function onPageShow() {
    cached = false;
    syncVisibility();
  }

  function close() {
    if (closed) return;
    closed = true;
    photos.cancel();
    pause();
    globalThis.document?.removeEventListener("visibilitychange", syncVisibility);
    globalThis.removeEventListener?.("focus", syncVisibility);
    globalThis.removeEventListener?.("pagehide", onPageHide);
    globalThis.removeEventListener?.("pageshow", onPageShow);
    // HTTP and socket mutations have independent ordering. An authenticated
    // rejoin already in flight must not recreate the player after leave.
    const leave = async () => {
      if (httpPulse) await httpPulse.catch(() => {});
      if (!client.closed) await client.mutation(api.rooms.leave, lease);
    };
    void withTimeout(leave(), 3_000)
      .catch(() => {})
      .finally(() => client.close());
  }

  // A sleeping device may have missed its lease renewal. The rejected edit
  // never committed, so it is safe to retry once with the same intended value.
  async function edit(send: () => Promise<unknown>) {
    try {
      if (closed) return;
      if (renewal?.joining || expired()) await renew(true);
      if (closed) return;
      try {
        await send();
      } catch (error) {
        if (closed || !(error instanceof ConvexError) || error.data !== "Rejoin room") throw error;
        await renew(true);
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
    roomId: opened.roomId,
    photoKeys: photos.photoKeys,
    loadPhotos: photos.loadPhotos,
    write(cell, input) {
      const value = answerLetter(input);
      return edit(() =>
        client.mutation(
          api.rooms.write,
          { ...pinned, cell, value },
          {
            optimisticUpdate(store) {
              const current = store.getQuery(api.rooms.play, play);
              if (current) store.setQuery(api.rooms.play, play, editAnswer(current, cell, value));
            },
          },
        ),
      );
    },
    setTentative(clue, tentative) {
      return edit(() =>
        client.mutation(
          api.rooms.setTentative,
          { ...pinned, clue, tentative },
          {
            optimisticUpdate(store) {
              const current = store.getQuery(api.rooms.play, play);
              if (current) store.setQuery(api.rooms.play, play, markClue(current, clue, tentative));
            },
          },
        ),
      );
    },
    cursor(next) {
      if (next === cell) return;
      cell = next;
      refresh();
    },
    close,
  };
}
