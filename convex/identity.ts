import type { QueryCtx } from "./_generated/server";
import { authComponent } from "./auth";

// Only the Better Auth provider in auth.config.ts can issue these identities.
export async function userId(ctx: QueryCtx): Promise<string | null> {
  if (!(await ctx.auth.getUserIdentity())) return null;
  // Reject revoked sessions immediately, even during the JWT's last 90 seconds.
  return (await authComponent.getAuthUser(ctx))._id;
}
