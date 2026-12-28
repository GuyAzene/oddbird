import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { userId } from "./identity";
import { capacity, getPlayable, lookup } from "./roomData";
import { presenceLifetime } from "../src/lib/presence";

export function findPlayer(ctx: QueryCtx, code: string, token: string) {
  return ctx.db
    .query("players")
    .withIndex("by_code_token", (q) => q.eq("code", code).eq("token", token))
    .unique();
}

// Check the private tab token before accepting a live edit.
export async function requireMember(ctx: MutationCtx, code: string, token: string) {
  const player = await findPlayer(ctx, code, token);
  // Only bindMember can issue a lease. Account and room deletion revoke it
  // in the same transaction, so an edit doesn't have to read the owner again.
  if (!player?.member || player.expires <= Date.now()) throw new ConvexError("Rejoin room");
  return player.member;
}

export async function bindMember(
  ctx: MutationCtx,
  existing: Doc<"players"> | null,
  {
    code,
    roomId,
    signedIn,
    guestKey,
  }: {
    code: string;
    roomId?: Id<"rooms">;
    signedIn?: boolean;
    guestKey?: string;
  },
) {
  if (guestKey !== undefined && (signedIn || !/^[0-9a-f]{32}$/.test(guestKey)))
    throw new ConvexError("Invalid guest key.");
  const legacy = !signedIn && !guestKey;
  const now = Date.now();
  const expires = now + presenceLifetime;
  const live = existing && existing.expires > now;
  const account = signedIn ? await userId(ctx) : null;
  if (signedIn && !account && !live) throw new ConvexError("Rejoin account");
  const owner = signedIn ? (account ? "a:" + account : null) : "g:" + guestKey;
  let bound = existing?.member ? await ctx.db.get("members", existing.member) : null;
  if (existing && (!legacy || existing.member)) {
    if (
      legacy ||
      !bound ||
      (roomId && roomId !== bound.roomId) ||
      (owner ? bound.owner !== owner : !bound.owner.startsWith("a:"))
    )
      throw new ConvexError("Rejoin room");
    // Room and account removal revoke leases atomically. A live member can
    // validate its immutable grid until the last verified puzzle deadline.
    if (live && bound.playable && (bound.renewUntil ?? 0) >= expires)
      return { member: bound._id, solo: bound.solo, playable: bound.playable, expires };
  }

  const entry = await lookup(ctx, code, roomId, expires);
  if (!entry || (bound && entry.room._id !== bound.roomId))
    throw new ConvexError("Room not found. Check the code and try again.");
  const playable = await getPlayable(ctx, entry);
  const renewUntil = entry.meta?.expiresAt;
  const lease = { playable, expires: Math.min(expires, renewUntil ?? Infinity) };
  if (legacy) return { ...lease, member: undefined, solo: undefined };
  if (!bound) {
    if (!owner) throw new ConvexError("Rejoin account");
    const roomId = entry.room._id;
    bound = await ctx.db
      .query("members")
      .withIndex("by_room_owner", (q) => q.eq("roomId", roomId).eq("owner", owner))
      .unique();
    if (!bound) {
      const member = await ctx.db.insert("members", {
        roomId,
        owner,
        playable,
        renewUntil,
        solo: true,
      });
      return { ...lease, member, solo: true };
    }
  }
  if (!bound.playable || (renewUntil ?? 0) > (bound.renewUntil ?? 0)) {
    await ctx.db.patch("members", bound._id, { playable, renewUntil });
  }
  return { ...lease, member: bound._id, solo: bound.solo };
}

// Order moves from independent tabs even if they land in the same millisecond.
// A heartbeat never changes this order. A new join already read the room's leases.
export async function nextMove(ctx: MutationCtx, member: Id<"members">, leases?: Doc<"players">[]) {
  const rows =
    leases ??
    (await ctx.db
      .query("players")
      .withIndex("by_member", (q) => q.eq("member", member))
      .take(capacity));
  let moved = Date.now();
  for (const row of rows) {
    if (row.member === member && row.moved !== undefined) moved = Math.max(moved, row.moved + 1);
  }
  return moved;
}
