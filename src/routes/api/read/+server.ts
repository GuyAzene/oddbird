import { json, error } from "@sveltejs/kit";
import { env } from "cloudflare:workers";
import { puzzleReader } from "../../../lib/server/ocr";
import { claimScan, sessionCookie } from "../../../lib/server/scanAccess";
import { validScanPart, validTargets } from "../../../lib/scanQuota";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request, url, getClientAddress, setHeaders }) => {
  setHeaders({ "cache-control": "private, no-store" });
  if (
    request.headers.get("origin") !== url.origin ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    error(403, "Upload from the app.");
  const cookie = sessionCookie(request);
  if (!cookie) error(401, "Sign in to scan a puzzle.");
  const reader = puzzleReader();
  if (!reader) error(503, "AI reading is unavailable. Enter the clues by hand or try again later.");
  const length = Number(request.headers.get("content-length"));
  if (!length || length > 6500000) error(413, "Try a smaller photo.");
  if (env.IMPORTS && !(await env.IMPORTS.limit({ key: getClientAddress() })).success)
    error(429, "Too many scans. Please wait a minute and retry.");
  const body = (await request.json().catch(() => null)) as {
    image?: unknown;
    targets?: unknown;
  } | null;
  if (
    !body ||
    !validScanPart(body) ||
    typeof body.image !== "string" ||
    !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(body.image)
  )
    error(400, "Invalid photo.");
  const pageReview = body.review && (body.mode === "layout" || body.mode === "crossword");
  const targets = pageReview && validTargets(body.targets) ? body.targets : undefined;
  if (pageReview && !targets) error(400, "Choose the clues to reread.");
  const { allowed, usage } = await claimScan(cookie, body);
  if (!allowed)
    return json(
      { message: `You’ve used all ${usage.limit} scans this month.`, usage },
      { status: 429 },
    );
  setHeaders({
    "x-scans-used": String(usage.used),
    "x-scans-limit": String(usage.limit),
    "x-scans-reset": String(usage.resetAt),
  });
  try {
    const { parsed } = targets
      ? await reader.read(body.mode, body.image, targets)
      : await reader.read(body.mode, body.image);
    return json(parsed);
  } catch {
    error(502, "The reader could not finish. Retake the photo or enter the missing clues.");
  }
};
