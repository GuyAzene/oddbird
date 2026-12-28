import { ConvexError } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { gridFor } from "../src/lib/puzzle";
import { answerLetter, type AnswerState } from "../src/lib/answer";

export const maxSide = 40;
export const maxTitle = 120;
export const maxClue = 500;
export const boardSizeLimit = 200_000;
export const capacity = 32;
const day = 24 * 60 * 60 * 1000;

type LegacyRoom = Extract<Doc<"rooms">, { puzzle: unknown }>;
type Copy = Exclude<Doc<"rooms">, LegacyRoom>;
type Entry = { room: LegacyRoom; meta: null } | { room: Copy; meta: Doc<"puzzles"> };

export function expiresAt(now: number, holder?: string) {
  return now + (holder ? 14 : 2) * day;
}

export function byCode(ctx: QueryCtx, code: string) {
  return ctx.db
    .query("rooms")
    .withIndex("by_code", (q) => q.eq("code", code))
    .unique();
}

// Keep the shared puzzle off the letter write path. A single indexed lookup
// covers every independent copy, even after the original uploader leaves.
export async function deadline(ctx: QueryCtx, meta: Doc<"puzzles">, room?: Copy) {
  const known = Math.max(meta.expiresAt, room?.renewUntil ?? 0);
  if (room && (!room.holder || (room.canShare && !meta.shareToken))) return known;
  const latest = await ctx.db
    .query("rooms")
    .withIndex("by_puzzle_renewal", (q) => q.eq("puzzleId", meta._id).gt("renewUntil", known))
    .order("desc")
    .first();
  return latest && "renewUntil" in latest ? (latest.renewUntil ?? known) : known;
}

async function metadata(ctx: QueryCtx, room: Doc<"rooms">, through: number): Promise<Entry | null> {
  if ("puzzle" in room) return { room, meta: null };
  const meta = await ctx.db.get("puzzles", room.puzzleId);
  if (!meta || meta.deleting) return null;
  // Only resolve other copies near the known deadline. Never turn a delayed
  // cleanup job into permission to reopen an expired room.
  const known = Math.max(meta.expiresAt, room.renewUntil ?? 0);
  const until = known > through ? known : await deadline(ctx, meta, room);
  return until > Date.now() ? { room, meta: { ...meta, expiresAt: until } } : null;
}

export async function lookup(
  ctx: QueryCtx,
  code: string,
  roomId?: Id<"rooms">,
  through = Date.now(),
) {
  const room = await byCode(ctx, code);
  if (!room || (roomId && roomId !== room._id)) return null;
  return metadata(ctx, room, through);
}

// The room is deleted atomically with its answers. Once edited, its own
// renewal is sufficient until it lapses, including for live subscriptions.
export async function playingRoom(ctx: QueryCtx, code: string, roomId?: Id<"rooms">) {
  const room = await byCode(ctx, code);
  if (!room || (roomId && roomId !== room._id)) return null;
  if ("renewUntil" in room && (room.renewUntil ?? 0) > Date.now()) return room;
  return (await metadata(ctx, room, Date.now()))?.room ?? null;
}

async function boardFor(ctx: QueryCtx, entry: Entry) {
  if (!entry.meta) return entry.room.puzzle;
  return (await ctx.db.get("boards", entry.meta.board))?.puzzle;
}

function playableMask(grid: ReturnType<typeof gridFor>) {
  const mask = new Uint8Array(Math.ceil(grid.entries.length / 8));
  for (let i = 0; i < grid.entries.length; i++) {
    if (grid.empty(i)) mask[i >> 3] |= 1 << (i & 7);
  }
  return mask.buffer;
}

// The grid is immutable. Validate moves and keystrokes without loading clues.
export async function getPlayable(ctx: MutationCtx, entry: Entry) {
  let mask = entry.meta?.playable;
  if (!mask) {
    const board = await boardFor(ctx, entry);
    if (!board) throw new ConvexError("This room is no longer available.");
    mask = playableMask(gridFor(board));
    if (entry.meta) {
      await ctx.db.patch("puzzles", entry.meta._id, {
        playable: mask,
        clueCount: board.clues.length,
      });
    }
  }
  return mask;
}

export function requirePlayable(mask: ArrayBuffer, cell: number) {
  // Pad bits at the end of the mask are always zero. Reject oversized input
  // before bitwise arithmetic truncates it to a signed 32-bit number.
  if (
    !Number.isInteger(cell) ||
    cell < 0 ||
    cell >= mask.byteLength * 8 ||
    !(new Uint8Array(mask)[cell >> 3] & (1 << (cell & 7)))
  )
    throw new ConvexError("Select an open cell.");
}

export async function requireClue(ctx: MutationCtx, entry: Entry, clue: number) {
  let count = entry.meta ? entry.meta.clueCount : entry.room.puzzle.clues.length;
  // Read an older puzzle's definitions only once, even when several rooms share it.
  if (count === undefined && entry.meta) {
    const board = await boardFor(ctx, entry);
    if (!board) throw new ConvexError("This room is no longer available.");
    count = board.clues.length;
    await ctx.db.patch("puzzles", entry.meta._id, { clueCount: count });
  }
  if (!Number.isInteger(clue) || clue < 0 || clue >= (count ?? 0))
    throw new ConvexError("Choose a clue in this room.");
}

function legacyLetters(ctx: QueryCtx, code: string) {
  return ctx.db
    .query("letters")
    .withIndex("by_code_cell", (q) => q.eq("code", code))
    .take(maxSide * maxSide);
}

// Spaces cannot occur in an answer letter. A separator per cell preserves
// gaps and treats a base letter with combining marks as one square.
export async function readAnswers(
  ctx: QueryCtx,
  room: Doc<"rooms">,
): Promise<{ state: AnswerState; legacy: Doc<"letters">[] }> {
  if ("answers" in room && room.answers) {
    const answers = await ctx.db.get("answers", room.answers);
    if (!answers) throw new ConvexError("This room is no longer available.");
    const { cells, tentative } = answers;
    return { state: { cells, tentative }, legacy: [] };
  }
  const legacy = await legacyLetters(ctx, room.code);
  const cells: string[] = [];
  for (const row of legacy) cells[row.cell] = answerLetter(row.value);
  return { state: { cells: cells.join(" ").trimEnd() }, legacy };
}

export async function removeLegacyLetters(ctx: MutationCtx, rows: Doc<"letters">[]) {
  for (let i = 0; i < rows.length; i += 200) {
    await Promise.all(rows.slice(i, i + 200).map((row) => ctx.db.delete("letters", row._id)));
  }
}

export function legacyPhotos(ctx: QueryCtx, code: string) {
  return ctx.db
    .query("sources")
    .withIndex("by_code", (q) => q.eq("code", code))
    .unique();
}

export async function addPuzzle(
  ctx: MutationCtx,
  puzzle: LegacyRoom["puzzle"],
  holder?: string,
  photos?: Id<"sources">,
  preview?: Doc<"boards">["preview"],
) {
  const board = await ctx.db.insert("boards", { puzzle, preview });
  const deadline = expiresAt(Date.now(), holder);
  const { title, rows, cols, kind } = puzzle;
  const grid = gridFor(puzzle);
  const id = await ctx.db.insert("puzzles", {
    title,
    rows,
    cols,
    kind,
    board,
    photos,
    total: grid.total,
    clueCount: puzzle.clues.length,
    playable: playableMask(grid),
    expiresAt: deadline,
  });
  // One timer per upload. A later move extends the deadline, not the timer count.
  await ctx.scheduler.runAt(deadline, internal.cleanup.expirePuzzle, { id });
  return id;
}

export async function addRoom(
  ctx: MutationCtx,
  puzzleId: Id<"puzzles">,
  holder?: string,
  canShare = false,
) {
  // A collision check and insert in a single transaction also handle racing creates.
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code: string;
  do {
    code = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join(
      "",
    );
  } while (await byCode(ctx, code));
  await ctx.db.insert("rooms", {
    code,
    puzzleId,
    holder,
    canShare,
    filled: 0,
    lastPlayed: Date.now(),
  });
  return code;
}

export async function migrateRoom(
  ctx: MutationCtx,
  room: LegacyRoom,
  progress?: { answers: Id<"answers">; filled: number },
) {
  const photos = await legacyPhotos(ctx, room.code);
  // These rooms have no reliable last-play timestamp. Give each one a single
  // 48-hour grace period and preserve its code, letters and original photos.
  const puzzleId = await addPuzzle(ctx, room.puzzle, undefined, photos?._id);
  await ctx.db.replace("rooms", room._id, {
    code: room.code,
    puzzleId,
    canShare: false,
    ...(progress ?? { filled: (await legacyLetters(ctx, room.code)).length }),
    lastPlayed: Date.now(),
  });
}

// A room can have many past visitors, even though only 32 people can be
// present at once. Drop the room immediately and drain any overflow by ID.
export async function removeBookmarks(ctx: MutationCtx, roomId: Id<"rooms">) {
  const limit = 100;
  const visitors = await ctx.db
    .query("joinedRooms")
    .withIndex("by_roomId_and_viewer", (q) => q.eq("roomId", roomId))
    .take(limit + 1);
  await Promise.all(visitors.slice(0, limit).map((row) => ctx.db.delete("joinedRooms", row._id)));
  if (visitors.length > limit)
    await ctx.scheduler.runAfter(0, internal.cleanup.removeBookmarks, { roomId });
}

export async function removeMembers(ctx: MutationCtx, roomId: Id<"rooms">) {
  const limit = 100;
  const members = await ctx.db
    .query("members")
    .withIndex("by_room_owner", (q) => q.eq("roomId", roomId))
    .take(limit + 1);
  await Promise.all(members.slice(0, limit).map((m) => ctx.db.delete("members", m._id)));
  if (members.length > limit)
    await ctx.scheduler.runAfter(0, internal.cleanup.removeMembers, { roomId });
}

export async function removeRoom(ctx: MutationCtx, room: Copy) {
  if (room.answers) await ctx.db.delete("answers", room.answers);
  else await removeLegacyLetters(ctx, await legacyLetters(ctx, room.code));
  const players = await ctx.db
    .query("players")
    .withIndex("by_code_token", (q) => q.eq("code", room.code))
    .take(capacity);
  await Promise.all([
    ...players.map((row) => ctx.db.delete("players", row._id)),
    removeBookmarks(ctx, room._id),
    removeMembers(ctx, room._id),
  ]);
  await ctx.db.delete("rooms", room._id);
}

// Account deletion and removing an individual copy share the same rules.
// A recipient's independent board can outlive the original room and link.
export async function removeCopy(ctx: MutationCtx, room: Copy, meta: Doc<"puzzles">) {
  await removeRoom(ctx, room);
  const remaining = await ctx.db
    .query("rooms")
    .withIndex("by_puzzle_holder", (q) => q.eq("puzzleId", meta._id))
    .first();
  if (!remaining) await removePuzzle(ctx, meta);
  else {
    // Deleting the most recently played copy must not shorten its siblings' lives.
    await ctx.db.patch("puzzles", meta._id, {
      expiresAt: Math.max(meta.expiresAt, room.renewUntil ?? 0),
      ...(room.canShare ? { shareToken: undefined } : {}),
    });
  }
}

export async function removePuzzle(ctx: MutationCtx, meta: Doc<"puzzles">) {
  if (meta.photos) {
    const photos = await ctx.db.get("sources", meta.photos);
    if (photos && "groups" in photos) {
      await Promise.all(photos.groups.map(({ file }) => ctx.storage.delete(file)));
    }
    await ctx.db.delete("sources", meta.photos);
  }
  await ctx.db.delete("boards", meta.board);
  await ctx.db.delete("puzzles", meta._id);
}
