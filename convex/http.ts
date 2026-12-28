import { httpRouter } from "convex/server";
import { authComponent, createAuth } from "./auth";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";

const http = httpRouter();
authComponent.registerRoutes(http, createAuth);

// The Worker can render a signed-in home in a single trip. The identity comes
// exclusively from the validated first-party session. Never serialize the session.
http.route({
  path: "/account/home",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const headers = { "cache-control": "private, no-store" };
    const session = await createAuth(ctx).api.getSession({
      headers: request.headers,
      query: { disableRefresh: true },
    });
    if (!session) return Response.json(null, { headers });
    const { id, name, email } = session.user;
    const library = await ctx.runQuery(internal.library.homeForAccount, { viewer: id });
    return Response.json({ user: { id, name, email }, ...library }, { headers });
  }),
});

export default http;
