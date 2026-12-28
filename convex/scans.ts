import { ConvexError, v } from "convex/values";
import { scanLimit, validScanPart, type ScanUsage } from "../src/lib/scanQuota";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, query, type QueryCtx } from "./_generated/server";
import { userId } from "./identity";

const scanLifetime = 60 * 60 * 1000;
export const scanSummary = v.object({ used: v.number(), limit: v.number(), resetAt: v.number() });

export function ledgerFor(ctx: QueryCtx, owner: string) {
  return ctx.db
    .query("scanUsage")
    .withIndex("by_owner", (q) => q.eq("owner", owner))
    .unique();
}

function monthAt(now: number) {
  const date = new Date(now);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  return { start: Date.UTC(year, month, 1), resetAt: Date.UTC(year, month + 1, 1) };
}

function summarize(scans: Doc<"scanUsage">["scans"], now: number): ScanUsage {
  const { start, resetAt } = monthAt(now);
  const used = scans.filter((scan) => scan.started >= start).length;
  return { used, limit: scanLimit, resetAt };
}

export async function usageFor(ctx: QueryCtx, owner: string) {
  const ledger = await ledgerFor(ctx, owner);
  return summarize(ledger?.scans ?? [], Date.now());
}

export const usage = query({
  args: {},
  returns: scanSummary,
  handler: async (ctx) => {
    const owner = await userId(ctx);
    if (!owner) throw new ConvexError("Sign in to scan a puzzle.");
    return usageFor(ctx, owner);
  },
});

// All sheets from one upload share an ID and may arrive out of order. Claim
// each part exactly once before the Worker makes a billable OCR request.
// The internal caller supplies the owner from a verified Better Auth session.
export const claim = internalMutation({
  args: {
    owner: v.string(),
    scanId: v.string(),
    mode: v.union(
      v.literal("sheet"),
      v.literal("layout"),
      v.literal("crossword"),
      v.literal("detail"),
    ),
    parts: v.number(),
    part: v.number(),
    review: v.optional(v.boolean()),
  },
  returns: v.object({
    status: v.union(v.literal(200), v.literal(400), v.literal(409), v.literal(429)),
    usage: v.optional(scanSummary),
  }),
  handler: async (ctx, args) => {
    if (!validScanPart(args)) return { status: 400 as const };
    const { owner, scanId, mode, parts, part, review } = args;
    const now = Date.now();
    const ledger = await ledgerFor(ctx, owner);
    const scans = ledger?.scans ?? [];
    const usage = summarize(scans, now);
    let scan = scans.find((item) => item.id === scanId);
    if (!scan) {
      if (review || mode === "detail") return { status: 409 as const };
      if (usage.used >= scanLimit) return { status: 429 as const, usage };
      scan = {
        id: scanId,
        started: now,
        mode,
        parts,
        seen: new ArrayBuffer(Math.ceil(parts / 8)),
        reviews: 0,
      };
      scans.push(scan);
      usage.used++;
    }
    if (now >= scan.started + scanLifetime) return { status: 409 as const };
    if (review) {
      const bit = 1 << part;
      if (scan.reviews & bit || (mode === "sheet" && scan.mode !== "sheet"))
        return { status: 409 as const };
      scan.reviews |= bit;
    } else {
      if (mode !== scan.mode || parts !== scan.parts) return { status: 409 as const };
      const seen = new Uint8Array(scan.seen);
      const bit = 1 << (part & 7);
      if (seen[part >> 3] & bit) return { status: 409 as const };
      seen[part >> 3] |= bit;
    }
    // Keep any uploads straddling midnight until their hour is up. At most
    // 20 entries belong to this month and 20 to the final hour last month.
    const { start } = monthAt(now);
    const keep = scans.filter((s) => s.started >= start || s.started + scanLifetime > now);
    if (ledger) await ctx.db.patch("scanUsage", ledger._id, { scans: keep });
    else await ctx.db.insert("scanUsage", { owner, scans: keep });
    return { status: 200 as const, usage };
  },
});
