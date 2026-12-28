import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { ledgerFor } from "./scans";
import {
  capacity,
  deadline,
  removeMembers as clearMembers,
  migrateRoom,
  removeBookmarks as clearBookmarks,
  removeCopy,
  removePuzzle,
  removeRoom,
} from "./roomData";

// Two copies at a time keeps even fully filled 40×40 boards comfortably
// within Convex's transaction size limits.
const batch = 2;

export const removeBookmarks = internalMutation({
  args: { roomId: v.id("rooms") },
  returns: v.null(),
  handler: async (ctx, { roomId }) => {
    await clearBookmarks(ctx, roomId);
    return null;
  },
});

export const removeMembers = internalMutation({
  args: { roomId: v.id("rooms") },
  returns: v.null(),
  handler: async (ctx, { roomId }) => {
    await clearMembers(ctx, roomId);
    return null;
  },
});

// Revoke every device in a friend’s room without touching the grid.
async function forgetMember(ctx: MutationCtx, member: Doc<"members">) {
  const leases = await ctx.db
    .query("players")
    .withIndex("by_member", (q) => q.eq("member", member._id))
    .take(capacity);
  await Promise.all(leases.map((p) => ctx.db.delete("players", p._id)));
  await ctx.db.delete("members", member._id);
}

// Invoked only by Better Auth's deletion hook and by bounded continuations.
// Delete the user's own rooms and shortcuts, never another player's room.
export const removeAccount = internalMutation({
  args: { userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const limit = 100;
    const [rooms, visits, ledger] = await Promise.all([
      ctx.db
        .query("rooms")
        .withIndex("by_holder_activity", (q) => q.eq("holder", userId))
        .take(batch + 1),
      ctx.db
        .query("joinedRooms")
        .withIndex("by_viewer_and_lastPlayed", (q) => q.eq("viewer", userId))
        .take(limit + 1),
      ledgerFor(ctx, userId),
    ]);
    if (ledger) await ctx.db.delete("scanUsage", ledger._id);
    await Promise.all(visits.slice(0, limit).map((row) => ctx.db.delete("joinedRooms", row._id)));
    for (const room of rooms.slice(0, batch)) {
      if (!("puzzleId" in room)) continue;
      const meta = await ctx.db.get("puzzles", room.puzzleId);
      if (meta) await removeCopy(ctx, room, meta);
      else await removeRoom(ctx, room);
    }
    const members = await ctx.db
      .query("members")
      .withIndex("by_owner", (q) => q.eq("owner", "a:" + userId))
      .take(batch + 1);
    for (const member of members.slice(0, batch)) await forgetMember(ctx, member);
    if (rooms.length > batch || visits.length > limit || members.length > batch)
      await ctx.scheduler.runAfter(0, internal.cleanup.removeAccount, { userId });
    return null;
  },
});

async function purge(ctx: MutationCtx, meta: Doc<"puzzles">) {
  const copies = await ctx.db
    .query("rooms")
    .withIndex("by_puzzle_holder", (q) => q.eq("puzzleId", meta._id))
    .take(batch + 1);
  for (const room of copies.slice(0, batch)) {
    if ("puzzleId" in room) await removeRoom(ctx, room);
  }
  if (copies.length <= batch) {
    await removePuzzle(ctx, meta);
    return false;
  }
  // Hide every remaining room and the share link in the first transaction.
  if (!meta.deleting)
    await ctx.db.patch("puzzles", meta._id, { deleting: true, shareToken: undefined });
  return true;
}

// Only advance the shared checkpoint when cleanup actually reaches it.
// The timer owns rescheduling. A concurrent sweep just moves the checkpoint
// out of the overdue index and leaves the existing timer in place.
async function nextDeadline(ctx: MutationCtx, meta: Doc<"puzzles">) {
  if (meta.deleting) return null;
  if (meta.expiresAt > Date.now()) return meta.expiresAt;
  const expiresAt = await deadline(ctx, meta);
  if (expiresAt <= Date.now()) return null;
  await ctx.db.patch("puzzles", meta._id, { expiresAt });
  return expiresAt;
}

export const expirePuzzle = internalMutation({
  args: { id: v.id("puzzles") },
  handler: async (ctx, { id }) => {
    const meta = await ctx.db.get("puzzles", id);
    if (!meta) return;
    const next = await nextDeadline(ctx, meta);
    if (next !== null) {
      await ctx.scheduler.runAt(next, internal.cleanup.expirePuzzle, { id });
      return;
    }
    if (await purge(ctx, meta)) {
      await ctx.scheduler.runAfter(0, internal.cleanup.expirePuzzle, { id });
    }
  },
});

// Recover overdue jobs and adopt pre-library rows in bounded, indexed pages.
// The next batch is scheduled only when work remains.
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const legacy = await ctx.db
      .query("rooms")
      .withIndex("by_puzzle_holder", (q) => q.eq("puzzleId", undefined))
      .take(batch + 1);
    for (const room of legacy.slice(0, batch)) {
      if ("puzzle" in room) await migrateRoom(ctx, room);
    }
    const overdue = await ctx.db
      .query("puzzles")
      .withIndex("by_expiry", (q) => q.lte("expiresAt", Date.now()))
      .take(batch + 1);
    let more = legacy.length > batch || overdue.length > batch;
    for (const meta of overdue.slice(0, batch)) {
      if ((await nextDeadline(ctx, meta)) === null && (await purge(ctx, meta))) more = true;
    }
    if (more) {
      await ctx.scheduler.runAfter(0, internal.cleanup.sweep, {});
    }
  },
});
