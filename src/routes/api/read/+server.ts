import { json, error } from "@sveltejs/kit";
import { env } from "cloudflare:workers";
import { puzzleReader } from "../../../lib/server/ocr";
import type { ReadMode } from "../../../lib/server/vision";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request, url, getClientAddress, setHeaders }) => {
  setHeaders({ "cache-control": "private, no-store" });
  if (
    request.headers.get("origin") !== url.origin ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    error(403, "Upload from the app.");
  const reader = puzzleReader();
  if (!reader) error(503, "AI reading is unavailable. Enter the clues by hand or try again later.");
  const length = Number(request.headers.get("content-length"));
  if (!length || length > 6500000) error(413, "Try a smaller photo.");
  if (env.IMPORTS && !(await env.IMPORTS.limit({ key: getClientAddress() })).success)
    error(429, "Too many scans. Please wait a minute and retry.");
  const body = (await request.json().catch(() => null)) as {
    mode: ReadMode;
    image: string;
  } | null;
  if (
    !body ||
    !["sheet", "layout", "crossword", "detail"].includes(body.mode) ||
    typeof body.image !== "string" ||
    !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(body.image)
  )
    error(400, "Invalid photo.");
  try {
    const { parsed } = await reader.read(body.mode, body.image);
    return json(parsed);
  } catch {
    error(502, "The reader could not finish. Retake the photo or enter the missing clues.");
  }
};
