import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { userId } from "./identity";
import { capacity } from "./roomData";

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
  roomId: Id<"rooms">,
  existing: Doc<"players"> | null,
  signedIn: boolean | undefined,
  guestKey: string | undefined,
) {
  if (guestKey !== undefined && (signedIn || !/^[0-9a-f]{32}$/.test(guestKey)))
    throw new ConvexError("Invalid guest key.");
  if (!signedIn && !guestKey) {
    if (existing?.member) throw new ConvexError("Rejoin room");
    return undefined; // A client from before per-room identities.
  }

  // Only a verified account can establish or restore a signed-in lease.
  // Its live WebSocket can renew the same lease using the original token.
  const account = signedIn ? await userId(ctx) : null;
  if (signedIn && !account && (!existing || existing.expires <= Date.now()))
    throw new ConvexError("Rejoin account");
  const owner = signedIn ? (account ? "a:" + account : null) : "g:" + guestKey;
  if (existing) {
    const bound = existing.member && (await ctx.db.get("members", existing.member));
    if (
      !bound ||
      bound.roomId !== roomId ||
      (owner ? bound.owner !== owner : !bound.owner.startsWith("a:"))
    )
      throw new ConvexError("Rejoin room");
    return bound._id;
  }
  if (!owner) throw new ConvexError("Rejoin account");

  const member = await ctx.db
    .query("members")
    .withIndex("by_room_owner", (q) => q.eq("roomId", roomId).eq("owner", owner))
    .unique();
  return member?._id ?? (await ctx.db.insert("members", { roomId, owner }));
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
