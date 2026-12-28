import { httpRouter } from "convex/server";
import { displayName } from "../src/lib/displayName";
import { validScanPart } from "../src/lib/scanQuota";
import { authComponent, createAuth } from "./auth";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";

const http = httpRouter();
authComponent.registerRoutes(http, createAuth);

const headers = { "cache-control": "private, no-store" };

function accountSession(ctx: ActionCtx, request: Request) {
  return createAuth(ctx).api.getSession({
    headers: request.headers,
    query: { disableRefresh: true },
  });
}

// The Worker can render a signed-in home in a single trip. The identity comes
// exclusively from the validated first-party session. Never serialize the session.
http.route({
  path: "/account/home",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const session = await accountSession(ctx, request);
    if (!session) return Response.json(null, { headers });
    const { id, name, email } = session.user;
    const library = await ctx.runQuery(internal.library.homeForAccount, { viewer: id });
    return Response.json({ user: { id, name, email }, ...library }, { headers });
  }),
});

http.route({
  path: "/account/scan",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const session = await accountSession(ctx, request);
    if (!session?.user.id || !displayName(session.user.name))
      return Response.json(null, { status: 401, headers });
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
      Number(request.headers.get("content-length")) > 1024
    )
      return Response.json(null, { status: 400, headers });
    const input: unknown = await request.json().catch(() => null);
    if (!validScanPart(input)) return Response.json(null, { status: 400, headers });
    // A different tab may have switched accounts since the upload began.
    if (input.owner !== session.user.id) return Response.json(null, { status: 401, headers });
    const { scanId, mode, parts, part, review } = input;
    const { status, usage } = await ctx.runMutation(internal.scans.claim, {
      owner: session.user.id,
      scanId,
      mode,
      parts,
      part,
      review,
    });
    return Response.json(usage ?? null, { status, headers });
  }),
});

export default http;
