import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { userId } from "./identity";
import { scanSummary, usageFor } from "./scans";
import {
  addRoom,
  boardSizeLimit,
  byCode,
  deadline,
  lookup,
  maxClue,
  maxTitle,
  migrateRoom,
  removeCopy,
} from "./roomData";

async function requireUser(ctx: QueryCtx) {
  const viewer = await userId(ctx);
  if (!viewer) throw new ConvexError("Sign in to manage your puzzles.");
  return viewer;
}

async function ownCopy(ctx: QueryCtx, code: string) {
  const viewer = await requireUser(ctx);
  const entry = await lookup(ctx, code);
  if (!entry?.meta || entry.room.holder !== viewer) {
    throw new ConvexError("This puzzle is not in your library.");
  }
  return entry;
}

const summary = v.object({
  code: v.string(),
  title: v.string(),
  progress: v.number(),
  lastPlayed: v.number(),
  expiresAt: v.number(),
});
const item = summary.extend({ canShare: v.boolean() });
const library = v.object({ items: v.array(item), joined: v.array(summary) });

// Home reads lightweight room and puzzle metadata only. Keep photos, boards
// and letters out of this query even when a room is nearly complete.
async function describe(ctx: QueryCtx, room: Doc<"rooms">) {
  if (!("puzzleId" in room)) return null;
  const meta = await ctx.db.get("puzzles", room.puzzleId);
  if (!meta || meta.deleting) return null;
  return {
    code: room.code,
    title: meta.title,
    progress: Math.floor((100 * room.filled) / meta.total),
    lastPlayed: room.lastPlayed,
    expiresAt: await deadline(ctx, meta, room),
  };
}

async function owned(ctx: QueryCtx, viewer: string) {
  const rooms = await ctx.db
    .query("rooms")
    .withIndex("by_holder_activity", (q) => q.eq("holder", viewer))
    .order("desc")
    .take(500);
  const items = await Promise.all(
    rooms.map(async (room) => {
      if (!("puzzleId" in room)) return null;
      const data = await describe(ctx, room);
      return data && { ...data, canShare: room.canShare };
    }),
  );
  return items.filter((entry) => entry !== null);
}

async function history(ctx: QueryCtx, viewer: string) {
  const bookmarks = await ctx.db
    .query("joinedRooms")
    .withIndex("by_viewer_and_lastPlayed", (q) => q.eq("viewer", viewer))
    .order("desc")
    .take(100);
  const joined = await Promise.all(
    bookmarks.map(async ({ roomId, lastPlayed }) => {
      const room = await ctx.db.get("rooms", roomId);
      if (!room) return null;
      const data = await describe(ctx, room);
      return data && { ...data, lastPlayed };
    }),
  );
  return joined.filter((entry) => entry !== null);
}

export const list = query({
  args: {},
  returns: v.array(item),
  handler: async (ctx) => {
    const viewer = await userId(ctx);
    return viewer ? owned(ctx, viewer) : [];
  },
});

export async function homeFor(ctx: QueryCtx, viewer: string) {
  const [items, joined] = await Promise.all([owned(ctx, viewer), history(ctx, viewer)]);
  // Scheduled expiry invalidates subscriptions. Also exclude overdue rows
  // when a one-shot home request lands before that job has run.
  const now = Date.now();
  return {
    items: items.filter((entry) => entry.expiresAt > now),
    joined: joined.filter((entry) => entry.expiresAt > now),
  };
}

export const home = query({
  args: {},
  returns: library,
  handler: async (ctx) => {
    const viewer = await userId(ctx);
    return viewer ? homeFor(ctx, viewer) : { items: [], joined: [] };
  },
});

// Only the first-party auth endpoint supplies the server-verified viewer.
export const homeForAccount = internalQuery({
  args: { viewer: v.string() },
  returns: library.extend({ scans: scanSummary }),
  handler: async (ctx, { viewer }) => {
    const [home, scans] = await Promise.all([homeFor(ctx, viewer), usageFor(ctx, viewer)]);
    return { ...home, scans };
  },
});

function bookmark(ctx: QueryCtx, roomId: Id<"rooms">, viewer: string) {
  return ctx.db
    .query("joinedRooms")
    .withIndex("by_roomId_and_viewer", (q) => q.eq("roomId", roomId).eq("viewer", viewer))
    .unique();
}

async function saveVisit(ctx: MutationCtx, viewer: string, code: string, importedAt?: number) {
  const entry = await lookup(ctx, code);
  const now = Date.now();
  if (!entry) return false;
  if (entry.meta) {
    if (entry.room.holder === viewer) return entry.room.canShare;
  } else await migrateRoom(ctx, entry.room);
  const roomId = entry.room._id;
  const previous = await bookmark(ctx, roomId, viewer);
  if (!previous) {
    await ctx.db.insert("joinedRooms", { viewer, roomId, lastPlayed: importedAt ?? now });
  } else if (importedAt === undefined && previous.lastPlayed !== now) {
    await ctx.db.patch("joinedRooms", previous._id, { lastPlayed: now });
  }
  return false;
}

// Rejoining moves this room to the top for this viewer without renewing the
// owner's retention deadline or changing anyone else's progress. Return
// uploader status here to avoid another authenticated request on every join.
export const remember = mutation({
  args: { code: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { code }) => saveVisit(ctx, await requireUser(ctx), code),
});

export const importRecents = mutation({
  args: { codes: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { codes }) => {
    const viewer = await requireUser(ctx);
    if (codes.length > 6) throw new ConvexError("Too many recent rooms.");
    // Old shortcuts had an order but no timestamps. Keep that order behind
    // real visits, even when two devices import the same rooms.
    const oldest = await ctx.db
      .query("joinedRooms")
      .withIndex("by_viewer_and_lastPlayed", (q) => q.eq("viewer", viewer))
      .first();
    let position = oldest?.lastPlayed ?? Date.now();
    for (const code of new Set(codes)) {
      if (/^[A-Z2-9]{6}$/.test(code)) await saveVisit(ctx, viewer, code, --position);
    }
    return null;
  },
});

export const forget = mutation({
  args: { code: v.string() },
  returns: v.null(),
  handler: async (ctx, { code }) => {
    const viewer = await requireUser(ctx);
    // An expired room can still have a bookmark while cleanup is queued.
    const room = await byCode(ctx, code);
    if (!room) return null;
    const previous = await bookmark(ctx, room._id, viewer);
    if (previous) await ctx.db.delete("joinedRooms", previous._id);
    return null;
  },
});

export const canShare = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const viewer = await userId(ctx);
    if (!viewer) return false;
    const entry = await lookup(ctx, code);
    return !!entry?.meta && entry.room.holder === viewer && entry.room.canShare;
  },
});

const change = v.object({ before: v.string(), after: v.string() });

// Compare only the edited fields. Other devices can correct different clues
// independently, and retrying a completed save is harmless.
function replacement(current: string, { before, after }: Infer<typeof change>, limit: number) {
  const text = after.trim();
  if (!text || text.length > limit)
    throw new ConvexError(`Enter between 1 and ${limit} characters.`);
  if (current !== before && current !== text)
    throw new ConvexError(
      "This puzzle changed on another device. Reopen the editor to see the latest text.",
    );
  return text;
}

export const edit = mutation({
  args: {
    code: v.string(),
    roomId: v.id("rooms"),
    title: v.optional(change),
    clues: v.array(change.extend({ index: v.number() })),
  },
  returns: v.number(),
  handler: async (ctx, { code, roomId, title, clues }) => {
    const { room, meta } = await ownCopy(ctx, code);
    if (room._id !== roomId) throw new ConvexError("This room is no longer available.");
    if (!room.canShare) throw new ConvexError("Only the original uploader can edit this puzzle.");
    const board = await ctx.db.get("boards", meta.board);
    if (!board) throw new ConvexError("This puzzle is no longer available.");
    const { puzzle } = board;
    if (clues.length > puzzle.clues.length) throw new ConvexError("Too many clue changes.");
    const nextTitle = title ? replacement(puzzle.title, title, maxTitle) : puzzle.title;
    let changed = nextTitle !== puzzle.title;
    const seen = new Set<number>();
    for (const patch of clues) {
      const { index } = patch;
      if (!Number.isInteger(index) || !puzzle.clues[index] || seen.has(index))
        throw new ConvexError("Choose each clue once.");
      seen.add(index);
      const clue = puzzle.clues[index];
      const text = replacement(clue.text, patch, maxClue);
      if (text !== clue.text) {
        clue.text = text;
        changed = true;
      }
    }
    const revision = meta.revision ?? 0;
    if (!changed) return revision;
    puzzle.title = nextTitle;
    if (JSON.stringify(puzzle).length >= boardSizeLimit)
      throw new ConvexError("This puzzle is too large. Shorten the definitions and try again.");
    // Every copy shares the board. Keep the grid, print, room activity,
    // answer letters and tentative indices in place.
    await ctx.db.patch("boards", board._id, { puzzle });
    await ctx.db.patch("puzzles", meta._id, { title: nextTitle, revision: revision + 1 });
    return revision + 1;
  },
});

export const share = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const { room, meta } = await ownCopy(ctx, code);
    if (!room.canShare) throw new ConvexError("Only the original uploader can share this puzzle.");
    if (meta.shareToken) return meta.shareToken;

    // A puzzle link is separate from every playable room code.
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    await ctx.db.patch("puzzles", meta._id, { shareToken: token });
    return token;
  },
});

async function invitation(ctx: QueryCtx, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const meta = await ctx.db
    .query("puzzles")
    .withIndex("by_share", (q) => q.eq("shareToken", token))
    .unique();
  if (!meta || meta.deleting) return null;
  const expiresAt = await deadline(ctx, meta);
  return expiresAt > Date.now() ? { ...meta, expiresAt } : null;
}

// Opening the link is read-only and reveals neither the original room nor
// its answers. Only an explicit, signed-in acceptance makes a new copy.
export const preview = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const invitationData = await invitation(ctx, token);
    if (!invitationData) return null;
    const { title, rows, cols, kind, expiresAt } = invitationData;
    return { title, rows, cols, kind, expiresAt };
  },
});

export const accept = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const viewer = await requireUser(ctx);
    const meta = await invitation(ctx, token);
    if (!meta) throw new ConvexError("This puzzle link is no longer available.");
    const existing = await ctx.db
      .query("rooms")
      .withIndex("by_puzzle_holder", (q) => q.eq("puzzleId", meta._id).eq("holder", viewer))
      .unique();
    if (existing) return existing.code;
    return addRoom(ctx, meta._id, viewer);
  },
});

export const remove = mutation({
  args: { code: v.string() },
  returns: v.null(),
  handler: async (ctx, { code }) => {
    const { room, meta } = await ownCopy(ctx, code);
    await removeCopy(ctx, room, meta);
    return null;
  },
});
