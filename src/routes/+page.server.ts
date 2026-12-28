import { PUBLIC_CONVEX_SITE_URL } from "$app/env/public";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { puzzleReader } from "../lib/server/ocr";
import { sessionCookie } from "../lib/server/scanAccess";
import type { ScanUsage } from "../lib/scanQuota";
import type { PageServerLoad } from "./$types";

type Home = FunctionReturnType<typeof api.library.home> & {
  user: { id: string; name: string; email: string };
  scans: ScanUsage;
};

export const load: PageServerLoad = async ({ request, depends, setHeaders }) => {
  depends("oddbird:home");
  setHeaders({ "cache-control": "private, no-store" });
  const readerName = puzzleReader()?.name ?? null;
  // No round trip for guests. Only the session cookie goes to our fixed backend.
  const cookie = sessionCookie(request);
  let home: Home | null = null;
  let failed = false;
  if (cookie && PUBLIC_CONVEX_SITE_URL) {
    try {
      const result = await fetch(PUBLIC_CONVEX_SITE_URL + "/account/home", {
        headers: { cookie },
        // workerd accepts "manual" and "follow". Reject any redirect below
        // without forwarding the session cookie to another destination.
        redirect: "manual",
        signal: AbortSignal.timeout(3500),
      });
      if (!result.ok) throw new Error();
      home = (await result.json()) as Home | null;
    } catch {
      failed = true;
    }
  }
  return { readerName, home, failed };
};
