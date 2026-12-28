import { error } from "@sveltejs/kit";
import { PUBLIC_CONVEX_SITE_URL } from "$app/env/public";
import type { RequestHandler } from "./$types";

// Proxy to a fixed Convex origin so Safari can use first-party session cookies.
// Forward only auth headers, and never accept a client-supplied proxy address.
const handle: RequestHandler = async ({ request, url, getClientAddress }) => {
  if (!PUBLIC_CONVEX_SITE_URL) error(503, "Sign-in is unavailable.");
  const headers = new Headers();
  const post = request.method === "POST";
  if (post && request.headers.get("origin") !== url.origin) error(403, "Sign in on Oddbird.");
  if (post && !request.headers.get("content-type")?.startsWith("application/json"))
    error(415, "Expected a JSON request.");
  for (const key of ["accept", "content-type", "origin", "user-agent", "sec-fetch-site"]) {
    const value = request.headers.get(key);
    if (value) headers.set(key, value);
  }
  // The parent domain may also host unrelated apps. Only pass Oddbird auth cookies.
  const cookies = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .filter((part) => /^(?:__Secure-)?better-auth\./.test(part));
  // With no credential to forward, a guest opening a room can skip Convex.
  // Better Auth still handles every request that might carry a session.
  if (!cookies?.length && request.method === "GET" && url.pathname === "/api/auth/get-session") {
    return Response.json(null, {
      headers: { "cache-control": "private, no-store", "referrer-policy": "no-referrer" },
    });
  }
  if (cookies?.length) headers.set("cookie", cookies.join("; "));
  headers.set("x-forwarded-for", getClientAddress());
  headers.set("x-better-auth-forwarded-host", url.host);
  headers.set("x-better-auth-forwarded-proto", url.protocol.slice(0, -1));
  if (post && Number(request.headers.get("content-length")) > 16384)
    error(413, "Request too large.");
  const result = await fetch(PUBLIC_CONVEX_SITE_URL + url.pathname + url.search, {
    method: request.method,
    headers,
    body: post ? await request.arrayBuffer() : undefined,
    redirect: "manual",
  });
  const response = new Response(result.body, result);
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("referrer-policy", "no-referrer");
  return response;
};
export const GET = handle;
export const POST = handle;
