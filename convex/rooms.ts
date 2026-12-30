import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import {
  env,
  internalAction,
  internalMutation,
  mutation,
  query,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server";
import { answerState, puzzle } from "./schema";
import type { Doc } from "./_generated/dataModel";
import { bindMember, findPlayer, nextMove, requireMember } from "./members";
import { jpeg, maxGroups, readGroups, storePhotos } from "./photos";
import { answerLetter, editAnswer, markClue, type AnswerState } from "../src/lib/answer";
import { displayName, nameError } from "../src/lib/displayName";
import { directions, gridFor, pictureAt, pictureCells, pictureKey, step } from "../src/lib/puzzle";
import { userId } from "./identity";
import {
  addPuzzle,
  addRoom,
  boardSizeLimit,
  capacity,
  expiresAt,
  getPlayable,
  playingRoom,
  legacyPhotos,
  lookup,
  maxClue,
  maxSide,
  maxTitle,
  migrateRoom,
  readAnswers,
  removeLegacyLetters,
  requireClue,
  requirePlayable,
} from "./roomData";

type Puzzle = Infer<typeof puzzle>;
const roomKey = { code: v.string(), roomId: v.optional(v.id("rooms")) };

function inside(p: Puzzle, cell: number) {
  return Number.isInteger(cell) && cell >= 0 && cell < p.rows * p.cols;
}

function validate({ sources, ...p }: Puzzle) {
  if (
    ![p.rows, p.cols].every((n) => Number.isInteger(n) && n >= 1 && n <= maxSide) ||
    p.title.length > maxTitle ||
    p.blocks.length > p.rows * p.cols ||
    p.clues.length > p.rows * p.cols * 2 ||
    JSON.stringify(p).length >= boardSizeLimit
  ) {
    throw new ConvexError("Check the puzzle size and title.");
  }
  const hidden = new Set(p.blocks);
  if (p.blocks.some((cell) => !inside(p, cell)))
    throw new ConvexError("A block is outside the grid.");
  // Validate each span before enumerating its squares. A picture can own a
  // clue at its edge, but cannot overlap another picture or a black square.
  for (const pic of p.pictures ?? []) {
    if (
      !inside(p, pic.cell) ||
      !Number.isInteger(pic.cols) ||
      pic.cols < 1 ||
      pic.cols + (pic.cell % p.cols) > p.cols ||
      !Number.isInteger(pic.rows) ||
      pic.rows < 1 ||
      pic.rows + Math.floor(pic.cell / p.cols) > p.rows
    )
      throw new ConvexError("A picture is outside the grid.");
    for (const cell of pictureCells(pic, p.cols)) {
      if (hidden.has(cell)) throw new ConvexError("Pictures and blocks cannot overlap.");
      hidden.add(cell);
    }
    if (!sources?.[pictureKey(pic)]) throw new ConvexError("A puzzle picture is missing.");
  }
  for (const clue of p.clues) {
    if (clue.cell !== null) {
      if (!inside(p, clue.cell) || p.blocks.includes(clue.cell)) {
        throw new ConvexError("A clue is outside the grid or on a block.");
      }
      hidden.add(clue.cell);
    }
    if (
      clue.text.length > maxClue ||
      (clue.number !== undefined && (!Number.isSafeInteger(clue.number) || clue.number < 0))
    ) {
      throw new ConvexError("Check the clue numbers and lengths.");
    }
  }
  if (
    hidden.size >= p.rows * p.cols ||
    p.clues.some((c) => !inside(p, c.start) || hidden.has(c.start))
  ) {
    throw new ConvexError("Every answer must start in an open cell.");
  }
  if (sources) validateImport(p, sources);
}

function validateImport(p: Puzzle, sources: Record<string, string>) {
  for (const { text, uncertain, cell, start, dir } of p.clues) {
    if (!text.trim() || uncertain) {
      throw new ConvexError("Check each missing or uncertain clue before starting.");
    }
    // The first step may bend, but it must cross a shared edge and must
    // never point right back at the clue it came from.
    if (
      p.kind === "arrowword" &&
      (cell === null ||
        !directions.some((d) => step(p, cell, d) === start) ||
        step(p, start, dir) === cell)
    ) {
      throw new ConvexError("Check the arrow and first letter of each clue.");
    }
    if (p.kind === "crossword" && cell !== null) {
      throw new ConvexError("Numbered crossword clues belong outside the grid.");
    }
  }
  const grid = gridFor(p);
  if (grid.entries.some((entry, i) => grid.empty(i) && !entry.words.length)) {
    throw new ConvexError("Each open cell must belong to an answer.");
  }

  const cells = new Set(
    p.clues.flatMap((c) => (c.cell === null || pictureAt(p, c.cell) ? [] : [String(c.cell)])),
  );
  for (const pic of p.pictures ?? []) cells.add(pictureKey(pic));
  let total = 0;
  for (const [key, url] of Object.entries(sources)) {
    total += url.length;
    if (total >= 560_000) throw new ConvexError("The source photos are too large.");
    if (key !== "page" && !cells.has(key)) throw new ConvexError("A photo has no matching clue.");
    const prefix = "data:image/jpeg;base64,";
    const data = url.slice(prefix.length);
    if (
      !url.startsWith(prefix) ||
      data.length % 4 !== 0 ||
      !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data) ||
      !atob(data.slice(-8)).endsWith("\xff\xd9")
    ) {
      throw new ConvexError("Source photos must be JPEG images.");
    }
  }
}

export const create = mutation({
  args: { puzzle },
  handler: async (ctx, args) => {
    const holder = (await userId(ctx)) ?? undefined;
    // Only the local demo and benchmarks seed anonymous puzzles. Use the
    // backend's own URL, never a client-provided origin or a website setting.
    if (!holder && !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(env.CONVEX_CLOUD_URL))
      throw new ConvexError("Sign in to create a puzzle.");
    validate(args.puzzle);
    const { sources, ...grid } = args.puzzle;
    const print = sources ? await storePhotos(ctx, sources, grid.clues[0]?.cell) : undefined;
    const photos = print?.groups.length
      ? await ctx.db.insert("sources", { groups: print.groups })
      : undefined;
    const id = await addPuzzle(ctx, grid, holder, photos, print?.preview);
    return addRoom(ctx, id, holder, !!holder);
  },
});

export const activeCodes = query({
  args: { codes: v.array(v.string()) },
  handler: async (ctx, { codes }) => {
    if (codes.length > 30) throw new ConvexError("Too many recent rooms.");
    const existing = await Promise.all(codes.map((code) => lookup(ctx, code)));
    return codes.filter((_, index) => existing[index]);
  },
});

export const exists = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => !!(await lookup(ctx, code)),
});

// On entry and after an edit, include a small preview and available crop
// keys. Never pass storage IDs or permanent file URLs to a participant.
async function openRoom(ctx: QueryCtx, code: string) {
  const entry = await lookup(ctx, code);
  if (!entry) return null;
  const board = entry.meta
    ? await ctx.db.get("boards", entry.meta.board)
    : { puzzle: entry.room.puzzle, preview: undefined };
  if (!board) return null;
  const photos = !entry.meta
    ? await legacyPhotos(ctx, code)
    : entry.meta.photos
      ? await ctx.db.get("sources", entry.meta.photos)
      : null;
  const { preview } = board;
  const sources =
    photos && "images" in photos
      ? photos.images
      : preview
        ? { [preview.key]: jpeg(preview.bytes) }
        : undefined;
  const grid: Puzzle = sources ? { ...board.puzzle, sources } : board.puzzle;
  return {
    roomId: entry.room._id,
    puzzleId: entry.meta?._id ?? null,
    revision: entry.meta?.revision ?? 0,
    puzzle: grid,
    groups: photos && "groups" in photos ? photos.groups.map(({ keys }) => keys) : [],
  };
}

export const open = query({
  args: { code: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      roomId: v.id("rooms"),
      puzzleId: v.union(v.id("puzzles"), v.null()),
      revision: v.number(),
      puzzle,
      groups: v.array(v.array(v.string())),
    }),
  ),
  handler: (ctx, { code }) => openRoom(ctx, code),
});

// All copies can watch the same counter. It reveals no puzzle content and
// never reads a room, answer, board or photo on the typing path. Clients
// still need a valid room code to retrieve the changed board through open.
export const revision = query({
  args: { puzzleId: v.id("puzzles") },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { puzzleId }) => {
    const meta = await ctx.db.get("puzzles", puzzleId);
    return meta && !meta.deleting ? (meta.revision ?? 0) : null;
  },
});

// Keep previous clients playable across a rolling deployment.
export const load = query({
  args: { code: v.string() },
  returns: v.union(v.null(), puzzle),
  handler: async (ctx, { code }) => (await openRoom(ctx, code))?.puzzle ?? null,
});

// File reads require a mutation. Recheck this specific invite on each batch,
// even if another copy still exists or a deleted room's code has been reused.
export const photos = mutation({
  args: { code: v.string(), roomId: v.id("rooms"), groups: v.array(v.number()) },
  returns: v.record(v.string(), v.bytes()),
  handler: async (ctx, { code, roomId, groups }) => {
    if (!groups.length || groups.length > maxGroups || new Set(groups).size !== groups.length)
      throw new ConvexError("Invalid photo groups.");
    const entry = await lookup(ctx, code);
    if (!entry?.meta?.photos || entry.room._id !== roomId)
      throw new ConvexError("This room is no longer available.");
    const print = await ctx.db.get("sources", entry.meta.photos);
    if (
      !print ||
      !("groups" in print) ||
      groups.some((i) => !Number.isInteger(i) || !print.groups[i])
    )
      throw new ConvexError("Invalid photo groups.");
    return readGroups(
      ctx,
      groups.map((i) => print.groups[i]),
    );
  },
});

// One live snapshot for letters and tentative clues. Older tabs still use letters.
export const play = query({
  args: roomKey,
  returns: v.union(answerState, v.null()),
  handler: async (ctx, { code, roomId }) => {
    const room = await playingRoom(ctx, code, roomId);
    return room ? (await readAnswers(ctx, room)).state : null;
  },
});

export const letters = query({
  args: { code: v.string() },
  returns: v.array(v.object({ cell: v.number(), value: v.string() })),
  handler: async (ctx, { code }) => {
    const room = await playingRoom(ctx, code);
    if (!room) return [];
    const { state } = await readAnswers(ctx, room);
    return state.cells.split(" ").flatMap((value, cell) => (value ? [{ cell, value }] : []));
  },
});

async function saveAnswers(
  ctx: MutationCtx,
  entry: NonNullable<Awaited<ReturnType<typeof lookup>>>,
  next: AnswerState,
  legacy: Doc<"letters">[],
  delta?: number,
) {
  let answers = entry.meta && entry.room.answers;
  if (answers) {
    await ctx.db.replace("answers", answers, next);
  } else {
    answers = await ctx.db.insert("answers", next);
    await removeLegacyLetters(ctx, legacy);
  }
  if (!entry.meta) {
    await migrateRoom(ctx, entry.room, { answers, filled: legacy.length + (delta ?? 0) });
    return;
  }
  const { room } = entry;
  // Marking a clue does not turn an idle board into a newly played one.
  if (delta === undefined) {
    if (!room.answers) await ctx.db.patch("rooms", room._id, { answers });
    return;
  }
  const now = Date.now();
  await ctx.db.patch("rooms", room._id, {
    answers,
    filled: room.filled + delta,
    lastPlayed: now,
    renewUntil: expiresAt(now, room.holder),
  });
}

export const write = mutation({
  args: {
    ...roomKey,
    cell: v.number(),
    value: v.string(),
    token: v.optional(v.string()),
    // Accept the former clue argument while older tabs are open.
    clue: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { code, roomId, cell, value: input, token, clue = -1 }) => {
    const value = answerLetter(input);
    const entry = await lookup(ctx, code, roomId);
    if (!entry) throw new ConvexError("This room is no longer available.");
    requirePlayable(await getPlayable(ctx, entry), cell);
    if (value && !/^[\p{L}\p{N}]\p{M}{0,5}$/u.test(value)) {
      throw new ConvexError("Enter one letter or digit.");
    }
    if (clue !== -1) {
      if (!token) throw new ConvexError("Choose a clue in this room.");
      await requireClue(ctx, entry, clue);
    }
    if (token !== undefined) await requireMember(ctx, code, token);
    const { state, legacy } = await readAnswers(ctx, entry.room);
    const next = editAnswer(state, cell, value);
    if (state === next) {
      const row = legacy.find((item) => item.cell === cell);
      if (row && row.value !== value) await ctx.db.patch("letters", row._id, { value });
      return null;
    }
    const delta = Number(!!value) - Number(!!state.cells.split(" ")[cell]);
    await saveAnswers(ctx, entry, next, legacy, delta);
    return null;
  },
});

export const setTentative = mutation({
  args: { ...roomKey, token: v.string(), clue: v.number(), tentative: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { code, roomId, token, clue, tentative }) => {
    const entry = await lookup(ctx, code, roomId);
    if (!entry) throw new ConvexError("This room is no longer available.");
    await requireMember(ctx, code, token);
    await requireClue(ctx, entry, clue);
    const { state, legacy } = await readAnswers(ctx, entry.room);
    const next = markClue(state, clue, tentative);
    if (next !== state) await saveAnswers(ctx, entry, next, legacy);
    return null;
  },
});

// Keep the cursor internal to this maintenance task. Each page commits
// independently, so restarting after an interruption is safe.
export const normalizeAnswerPage = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), dryRun: v.boolean() },
  handler: async (ctx, { cursor, dryRun }) => {
    const page = await ctx.db.query("letters").paginate({ cursor, numItems: 250 });
    let matched = 0;
    for (const row of page.page) {
      const value = answerLetter(row.value);
      if (value === row.value) continue;
      matched++;
      if (!dryRun) await ctx.db.patch("letters", row._id, { value });
    }
    return { scanned: page.page.length, matched, cursor: page.isDone ? null : page.continueCursor };
  },
});

export const normalizeAnswerLetters = internalAction({
  args: { dryRun: v.boolean() },
  handler: async (
    ctx,
    { dryRun },
  ): Promise<{ scanned: number; matched: number; updated: number }> => {
    let cursor: string | null = null;
    let scanned = 0;
    let matched = 0;
    do {
      const page: { scanned: number; matched: number; cursor: string | null } =
        await ctx.runMutation(internal.rooms.normalizeAnswerPage, { cursor, dryRun });
      scanned += page.scanned;
      matched += page.matched;
      cursor = page.cursor;
    } while (cursor !== null);
    return { scanned, matched, updated: dryRun ? 0 : matched };
  },
});

function participants(ctx: QueryCtx, code: string) {
  return ctx.db
    .query("players")
    .withIndex("by_code_token", (q) => q.eq("code", code))
    .take(capacity);
}

export const players = query({
  args: { code: v.string() },
  returns: v.array(
    v.object({
      id: v.union(v.id("members"), v.id("players")),
      name: v.string(),
      color: v.number(),
      cell: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx, { code }) => {
    // Leases end by the puzzle deadline, and removing a room also removes
    // its leases. Reading only those rows keeps letters out of presence updates.
    const now = Date.now();
    const rows = (await participants(ctx, code)).filter((row) => row.expires > now);
    // Stable join order, one cursor per member. Each tab retains its own
    // position so closing the most recent one reveals the previous cursor.
    const visible = new Map<string, (typeof rows)[number]>();
    for (const row of rows.sort((a, b) => a._creationTime - b._creationTime)) {
      const id = row.member ?? row._id;
      const current = visible.get(id);
      if (!current || (row.moved ?? 0) > (current.moved ?? 0)) visible.set(id, row);
    }
    return [...visible.values()].map(({ _id, member, name, color, cell }) => ({
      id: member ?? _id,
      name,
      color,
      cell,
    }));
  },
});

export const pulse = mutation({
  args: {
    ...roomKey,
    token: v.string(),
    name: v.string(),
    cell: v.union(v.number(), v.null()),
    signedIn: v.optional(v.boolean()),
    guestKey: v.optional(v.string()),
  },
  returns: v.union(v.id("members"), v.id("players")),
  handler: async (ctx, args) => {
    const { code, token, name, cell, guestKey } = args;
    if (!/^[0-9a-f]{32}$/.test(token) || token === guestKey)
      throw new ConvexError("Reload to rejoin the room.");
    const existing = await findPlayer(ctx, code, token);
    const { member, solo, playable, expires } = await bindMember(ctx, existing, args);
    if (cell !== null) requirePlayable(playable, cell);
    const now = Date.now();
    if (existing && existing.expires > now) {
      let moved = existing.moved;
      if (member && cell !== existing.cell) {
        moved = solo ? Math.max(now, (moved ?? 0) + 1) : await nextMove(ctx, member);
      }
      await ctx.db.patch("players", existing._id, { cell, expires, moved });
      return member ?? existing._id;
    }
    // Validate on entry so players already connected under the old default can finish.
    const chosen = displayName(name);
    if (!chosen) throw new ConvexError(nameError);
    const rows = await participants(ctx, code);
    const people = rows.filter((p) => p.expires > now);
    for (const p of rows) {
      if (p.expires <= now) await ctx.db.delete("players", p._id);
    }
    if (people.length === capacity) throw new ConvexError("This room is full.");
    const sibling = member && people.find((p) => p.member === member);
    // Joining already checks the whole room for capacity. Changing this flag
    // and inserting the lease in the same transaction also orders racing moves.
    if (member && solo !== !sibling) await ctx.db.patch("members", member, { solo: !sibling });
    const color =
      sibling?.color ??
      [0, 1, 2, 3, 4, 5].find((i) => !people.some((p) => p.color === i)) ??
      people.length % 6;
    const id = await ctx.db.insert("players", {
      code,
      token,
      member,
      moved: member && cell !== null ? await nextMove(ctx, member, people) : undefined,
      name: chosen,
      color,
      cell,
      expires,
    });
    await ctx.scheduler.runAt(expires, internal.rooms.expire, { id });
    return member ?? id;
  },
});

export const leave = mutation({
  args: { code: v.string(), token: v.string() },
  handler: async (ctx, { code, token }) => {
    const player = await findPlayer(ctx, code, token);
    if (player) await ctx.db.delete("players", player._id);
  },
});

// One scheduled check per device lease, even while the cursor moves rapidly.
export const expire = internalMutation({
  args: { id: v.id("players") },
  handler: async (ctx, { id }) => {
    const player = await ctx.db.get("players", id);
    if (!player) return;
    if (player.expires > Date.now()) {
      await ctx.scheduler.runAt(player.expires, internal.rooms.expire, { id });
    } else {
      await ctx.db.delete("players", id);
    }
  },
});
