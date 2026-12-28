import { createAuthClient } from "better-auth/svelte";
import { magicLinkClient } from "better-auth/client/plugins";
import { convexClient } from "@convex-dev/better-auth/client/plugins";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { PUBLIC_CONVEX_URL } from "$app/env/public";

export const auth = createAuthClient({
  plugins: [convexClient(), magicLinkClient()],
  fetchOptions: { credentials: "same-origin", cache: "no-store" },
});
export type Account = typeof auth.$Infer.Session.user;

export function failure(error: unknown, fallback: string) {
  return error instanceof ConvexError && typeof error.data === "string" ? error.data : fallback;
}

// Never persist a bearer token. Each private operation gets a fresh short-lived
// JWT from the browser's first-party session. Room codes remain guest invitations.
export async function accountClient(expectedId: string, signal?: AbortSignal) {
  const { data, error } = await auth.convex.token({ fetchOptions: { signal } });
  if (error || !data?.token) throw new Error("Sign in again to use your puzzles.");
  // A second tab may have switched accounts since the user opened the page.
  // This client-side check is for UX. Convex verifies the JWT on each request.
  const payload = data.token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  if (JSON.parse(atob(payload)).sub !== expectedId)
    throw new Error("Your account changed. Reload and try again.");
  const client = new ConvexHttpClient(PUBLIC_CONVEX_URL, {
    fetch: signal ? (resource, options) => fetch(resource, { ...options, signal }) : undefined,
  });
  client.setAuth(data.token);
  return client;
}
