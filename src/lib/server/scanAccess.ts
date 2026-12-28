import { PUBLIC_CONVEX_SITE_URL } from "$app/env/public";
import { error } from "@sveltejs/kit";
import { scanLimit, type ScanPart, type ScanUsage } from "../scanQuota";

export function sessionCookie(request: Request) {
  return request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((part) => /^(?:__Secure-)?better-auth\.session_token=.+/.test(part));
}

// Only the first-party session and the small scan descriptor cross to Convex.
// Never forward the photo, untrusted headers or a client-selected destination.
export async function claimScan(cookie: string, input: ScanPart) {
  const { owner, mode, scanId, part, parts, review } = input;
  const unavailable = "Couldn’t check your scan allowance. Please try again.";
  if (!PUBLIC_CONVEX_SITE_URL) error(503, unavailable);
  const response = await fetch(PUBLIC_CONVEX_SITE_URL + "/account/scan", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ owner, mode, scanId, part, parts, review }),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!response) error(503, unavailable);
  if (response.status === 401) error(401, "Sign in again to scan a puzzle.");
  if (response.status === 409)
    error(409, "This scan has ended. You can still edit the clues by hand.");
  if (response.status === 400) error(400, "Invalid scan. Choose the photo again.");
  if (response.status !== 200 && response.status !== 429) error(503, unavailable);
  const data = (await response.json().catch(() => null)) as ScanUsage | null;
  if (
    !data ||
    data.limit !== scanLimit ||
    !Number.isInteger(data.used) ||
    data.used < 0 ||
    data.used > data.limit ||
    (response.status === 429 && data.used !== data.limit) ||
    !Number.isSafeInteger(data.resetAt)
  )
    error(503, unavailable);
  const { used, limit, resetAt } = data;
  return { allowed: response.ok, usage: { used, limit, resetAt } };
}
