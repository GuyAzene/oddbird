/// <reference types="vite/client" />
import { register } from "@convex-dev/better-auth/test";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { mini } from "./fixtures/minis";

const modules = import.meta.glob("../convex/**/*.ts");
const site = "https://oddbird.example";
const email = "friend@example.com";
const password = "trusted-test-password";
function setup() {
  vi.stubEnv("SITE_URL", site);
  vi.stubEnv("CONVEX_SITE_URL", "https://test.convex.site");
  vi.stubEnv("BETTER_AUTH_SECRET", crypto.randomUUID() + crypto.randomUUID());
  vi.stubEnv("EMAIL_FROM", "Oddbird <hello@example.com>");
  vi.stubEnv("RESEND_API_KEY", "test-only");
  const t = convexTest({ schema, modules });
  register(t);
  const inbox: URL[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("https://api.resend.com/emails");
    if (typeof init.body !== "string") throw new Error("Expected a JSON email");
    const message = JSON.parse(init.body);
    expect(message.to).toEqual([email]);
    inbox.push(new URL(message.text.split("\n\n")[2]));
    return Response.json({ id: "one" });
  });
  const post = (path: string, body: unknown, cookie = "") =>
    t.fetch("/api/auth/" + path, {
      method: "POST",
      headers: { origin: site, "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    });
  const signup = async () => {
    const r = await post("sign-up/email", { email, password, name: "Friend" });
    expect(r.status).toBe(200);
    const cookie = r.headers
      .getSetCookie()
      .find((s) => s.includes(".session_token="))
      ?.split(";")[0];
    if (!cookie) throw new Error("Missing auth cookie");
    return cookie;
  };
  const home = async (cookie: string) =>
    (await t.fetch("/account/home", { headers: { cookie } })).json() as Promise<{
      user: { id: string; email: string };
      items: { code: string }[];
    } | null>;
  return { t, inbox, post, signup, home };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("loads the account and library in one request and revokes access when deleting", async () => {
  const { t, post, signup, home } = setup();
  const cookie = await signup();
  const user = await home(cookie);
  if (!user) throw new Error("Missing account");
  expect(user).toEqual({
    user: { id: expect.any(String), email, name: "Friend" },
    items: [],
    joined: [],
  });
  expect(await home("")).toBeNull();
  const current = (await (
    await t.fetch("/api/auth/get-session", { headers: { cookie } })
  ).json()) as { session: { id: string } };
  const account = t.withIdentity({ subject: user.user.id, sessionId: current.session.id });
  vi.useFakeTimers();
  const code = await account.mutation(api.rooms.create, { puzzle: mini });
  expect((await home(cookie))?.items[0].code).toBe(code);
  expect((await post("delete-user", {}, cookie)).ok).toBe(false);
  expect((await post("delete-user", { password: "wrong-password" }, cookie)).ok).toBe(false);
  expect((await post("delete-user", { password }, cookie)).status).toBe(200);
  await vi.advanceTimersByTimeAsync(10);
  await t.finishInProgressScheduledFunctions();
  expect(await home(cookie)).toBeNull();
  expect(await t.query(api.rooms.exists, { code })).toBe(false);
  await expect(account.query(api.library.home, {})).rejects.toThrow();
  vi.clearAllTimers();
}, 15000);

it("keeps password sign-in available while account mail is unconfigured", async () => {
  const { t, post, signup, home, inbox } = setup();
  vi.stubEnv("RESEND_API_KEY", undefined);
  expect(await t.query(api.account.emailEnabled, {})).toBe(false);
  const cookie = await signup();
  expect((await home(cookie))?.user.email).toBe(email);
  expect((await post("request-password-reset", { email })).status).toBe(503);
  expect((await post("sign-in/magic-link", { email })).status).toBe(503);
  expect(inbox).toHaveLength(0);
});

it("requests proof of mailbox ownership before enabling passwordless login", async () => {
  const { t, post, signup, inbox } = setup();
  await signup();
  vi.useFakeTimers();
  expect((await post("sign-in/magic-link", { email })).status).toBe(200);
  await vi.advanceTimersByTimeAsync(10);
  await t.finishInProgressScheduledFunctions();
  expect(inbox.map((url) => url.pathname)).toEqual(["/reset-password"]);
  expect((await post("sign-in/email", { email, password })).ok).toBe(true);
});

it("proves email ownership on first use, then signs in by one-time link", async () => {
  const { t, post, signup, home, inbox } = setup();
  const cookie = await signup();
  expect(await t.query(api.account.emailEnabled, {})).toBe(true);
  vi.useFakeTimers();
  async function request(path: string, address = email) {
    const r = await post(path, {
      email: address,
      callbackURL: "https://untrusted.example/blocked",
    });
    expect(r.status).toBe(200);
    await vi.advanceTimersByTimeAsync(10);
    await t.finishInProgressScheduledFunctions();
    return r.json();
  }
  const unknown = await request("request-password-reset", "unknown@example.com");
  expect(inbox).toHaveLength(0);
  expect(await request("request-password-reset")).toEqual(unknown);
  expect(inbox).toHaveLength(1);
  const reset = inbox[0];
  expect(reset.pathname).toBe("/reset-password");
  expect(reset.search).toBe("");
  const token = new URLSearchParams(reset.hash.slice(1)).get("token");
  const newPassword = "a different password";
  expect((await post("reset-password", { token, newPassword })).ok).toBe(true);
  expect((await post("reset-password", { token, newPassword })).ok).toBe(false);
  expect(await home(cookie)).toBeNull();
  await request("sign-in/magic-link");
  const link = inbox[1];
  expect(link.pathname).toBe("/api/auth/magic-link/verify");
  expect(link.searchParams.get("callbackURL")).toBe("/");
  const visit = () => t.fetch(link.pathname + link.search);
  const first = await visit();
  expect(first.headers.get("location")).toBe(site + "/");
  const again = await visit();
  expect(again.headers.get("location")).toContain("login=expired");
  expect((await post("sign-in/email", { email, password: newPassword })).ok).toBe(true);
}, 15000);
