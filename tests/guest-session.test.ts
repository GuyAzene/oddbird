import { afterEach, expect, it, vi } from "vite-plus/test";
import { GET } from "../src/routes/api/auth/[...path]/+server";

vi.mock("$app/env/public", () => ({ PUBLIC_CONVEX_SITE_URL: "https://app.convex.site" }));
afterEach(() => {
  vi.unstubAllGlobals();
});

function session(cookie?: string, path = "get-session") {
  const url = new URL("https://example.com/api/auth/" + path);
  return GET({
    request: new Request(url, { headers: cookie ? { cookie } : {} }),
    url,
    getClientAddress: () => "127.0.0.1",
  } as Parameters<typeof GET>[0]);
}

it("answers guest session checks on the Worker without contacting Convex", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const cookie of [undefined, "unrelated=1; other=2"]) {
    const result = await session(cookie);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toBeNull();
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("forwards session cookies and other Better Auth requests to Convex", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetch);
  for (const prefix of ["__Secure-", ""]) {
    const cookie = prefix + "better-auth.session_token=example";
    const result = await session("other=1; " + cookie);
    expect(await result.json()).toEqual({ ok: true });
    const [url, init] = fetch.mock.calls.at(-1)!;
    expect(url).toBe("https://app.convex.site/api/auth/get-session");
    expect(new Headers(init?.headers).get("cookie")).toBe(cookie);
  }
  await session(undefined, "magic-link/verify");
  expect(fetch).toHaveBeenCalledTimes(3);
});
