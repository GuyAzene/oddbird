/// <reference types="vite/client" />
import { register } from "@convex-dev/better-auth/test";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { mini } from "./fixtures/minis";
import { authNotice, authReturn, verifySignInPath } from "../src/lib/authReturn";

const modules = import.meta.glob("../convex/**/*.ts");
const site = "https://oddbird.example";
const email = "friend@example.com";
const password = "trusted-test-password";
function sessionCookie(response: Response) {
  const cookie = response.headers
    .getSetCookie()
    .find((s) => s.includes(".session_token="))
    ?.split(";")[0];
  if (!cookie) throw new Error("Missing auth cookie");
  return cookie;
}

function setup() {
  vi.stubEnv("SITE_URL", site);
  vi.stubEnv("CONVEX_SITE_URL", "https://test.convex.site");
  vi.stubEnv("BETTER_AUTH_SECRET", crypto.randomUUID() + crypto.randomUUID());
  vi.stubEnv("EMAIL_FROM", "Oddbird <hello@example.com>");
  vi.stubEnv("RESEND_API_KEY", "test-only");
  const t = convexTest({ schema, modules });
  register(t);
  const inbox: URL[] = [];
  const subjects: string[] = [];
  const messages: { text: string; html: string }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("https://api.resend.com/emails");
    if (typeof init.body !== "string") throw new Error("Expected a JSON email");
    const message = JSON.parse(init.body);
    expect(message.to).toEqual([email]);
    subjects.push(message.subject);
    messages.push(message);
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
    return sessionCookie(r);
  };
  const home = async (cookie: string) =>
    (await t.fetch("/account/home", { headers: { cookie } })).json() as Promise<{
      user: { id: string; email: string; name: string };
      items: { code: string }[];
    } | null>;
  async function deliver(path: string, body: Record<string, unknown>) {
    const response = await post(path, { email, ...body });
    expect(response.status).toBe(200);
    await vi.advanceTimersByTimeAsync(10);
    await t.finishInProgressScheduledFunctions();
    return response.json();
  }
  const visit = (link: URL) => t.fetch(link.pathname + link.search);
  return { t, inbox, subjects, messages, post, signup, home, deliver, visit };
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
    scans: { used: 0, limit: 20, resetAt: expect.any(Number) },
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

it("rejects a stale editor after sign-out even while the original room is open", async () => {
  const { t, post, signup } = setup();
  const cookie = await signup();
  const { user, session } = (await (
    await t.fetch("/api/auth/get-session", { headers: { cookie } })
  ).json()) as { user: { id: string }; session: { id: string } };
  const account = t.withIdentity({ subject: user.id, sessionId: session.id });
  vi.useFakeTimers();
  const code = await account.mutation(api.rooms.create, { puzzle: mini });
  const room = await t.query(api.rooms.open, { code });
  if (!room) throw new Error("Missing room");
  const editor = { code, roomId: room.roomId, clues: [] };
  const title = { before: mini.title, after: "This week's crossword" };
  expect(await account.mutation(api.library.edit, { ...editor, title })).toBe(1);
  expect((await post("sign-out", {}, cookie)).ok).toBe(true);
  await expect(
    account.mutation(api.library.edit, {
      ...editor,
      title: { before: title.after, after: "After sign-out" },
    }),
  ).rejects.toThrow();
  expect(await t.query(api.rooms.open, { code })).toMatchObject({
    revision: 1,
    puzzle: { title: title.after },
  });
  vi.clearAllTimers();
});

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

it("confirms the first magic sign-in without a password reset and keeps the existing library", async () => {
  const { t, post, signup, home, inbox, subjects, messages, deliver, visit } = setup();
  const cookie = await signup();
  const { user, session } = (await (
    await t.fetch("/api/auth/get-session", { headers: { cookie } })
  ).json()) as { user: { id: string }; session: { id: string } };
  const account = t.withIdentity({ subject: user.id, sessionId: session.id });
  vi.useFakeTimers();
  const code = await account.mutation(api.rooms.create, { puzzle: mini });
  const callbackURL = "/?scan=1";
  await deliver("sign-in/magic-link", { callbackURL, metadata: { firstVerification: false } });
  expect(subjects).toEqual(["Sign in to Oddbird"]);
  expect(messages[0].text).toContain("remove your old password");
  expect(messages[0].html).toContain("remove your old password");
  const link = inbox[0];
  expect(link.origin + link.pathname + link.search).toBe(site + "/?login=verify");
  const fragment = new URLSearchParams(link.hash.slice(1));
  expect(fragment.get("returnTo")).toBe(callbackURL);
  const token = fragment.get("token");
  if (!token) throw new Error("Missing magic link token");

  // Until confirmation, both the original session and password still work.
  expect((await home(cookie))?.user.id).toBe(user.id);
  const other = sessionCookie(await post("sign-in/email", { email, password }));
  const verify = new URL(verifySignInPath(token, fragment.get("returnTo")), site);
  const signedIn = await visit(verify);
  expect(signedIn.headers.get("location")).toBe(site + callbackURL);
  const current = sessionCookie(signedIn);
  expect(await home(current)).toMatchObject({
    user: { id: user.id, name: "Friend" },
    items: [{ code }],
  });
  expect(await home(cookie)).toBeNull();
  expect(await home(other)).toBeNull();
  expect((await post("sign-in/email", { email, password })).ok).toBe(false);
  const replay = new URL((await visit(verify)).headers.get("location")!);
  expect(replay.searchParams.get("login")).toBe("expired");
  expect(replay.searchParams.get("returnTo")).toBe(callbackURL);

  await deliver("sign-in/magic-link", { callbackURL: "/room/ABCD23" });
  expect(inbox[1].pathname).toBe("/api/auth/magic-link/verify");
  expect(messages[1].text).not.toContain("remove your old password");
  const next = await visit(inbox[1]);
  expect(next.headers.get("location")).toBe(site + "/room/ABCD23");
  expect((await home(current))?.user.id).toBe(user.id);
  vi.clearAllTimers();
}, 15000);

it("pins confirmation to the local verification endpoint and sanitizes the return path", () => {
  const path = verifySignInPath("example&callbackURL=//elsewhere", "https://untrusted.example");
  const url = new URL(path, site);
  expect(url.origin + url.pathname).toBe(site + "/api/auth/magic-link/verify");
  expect(url.searchParams.getAll("callbackURL")).toEqual(["/"]);
  expect(url.searchParams.get("errorCallbackURL")).toBe("/?login=expired");
});

it("proves email ownership on first use, then signs in by one-time link", async () => {
  const { t, post, signup, home, inbox, deliver } = setup();
  const cookie = await signup();
  expect(await t.query(api.account.emailEnabled, {})).toBe(true);
  vi.useFakeTimers();
  async function request(path: string, address = email) {
    return deliver(path, {
      email: address,
      callbackURL: "https://untrusted.example/blocked",
    });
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
  const verified = sessionCookie(await post("sign-in/email", { email, password: newPassword }));
  await request("sign-in/magic-link");
  const link = inbox[1];
  expect(link.pathname).toBe("/api/auth/magic-link/verify");
  expect(link.searchParams.get("callbackURL")).toBe("/");
  const visit = () => t.fetch(link.pathname + link.search);
  const first = await visit();
  expect(first.headers.get("location")).toBe(site + "/");
  const again = await visit();
  expect(again.headers.get("location")).toContain("login=expired");
  expect((await home(verified))?.user.email).toBe(email);
  expect((await post("sign-in/email", { email, password: newPassword })).ok).toBe(true);
}, 15000);

it("accepts only Oddbird destinations, including a pending scan", () => {
  for (const path of ["/", "/?scan=1", "/?join=1", "/room/ABCD23", "/share/" + "f".repeat(64)]) {
    expect(authReturn(path)).toBe(path);
    const retry = new URL(authNotice("reset", path), site);
    expect(retry.pathname).toBe("/");
    expect(retry.searchParams.get("login")).toBe("reset");
    expect(authReturn(retry.searchParams.get("returnTo"))).toBe(path);
  }
  for (const path of [
    null,
    1,
    "//another.example",
    "https://another.example",
    "/?scan=1&next=//example.com",
    "/room/ABCDEF?query=1",
    "/share/1234",
    "/room/ABCDEF/..",
    "/reset-password",
  ]) {
    expect(authReturn(path)).toBe("/");
    expect(authNotice("expired", path)).toBe("/?login=expired");
  }
});

it.each(["", "  ", "Guest", "\u200B", "a".repeat(33)])(
  "rejects invalid magic signup name %j without sending email",
  async (name) => {
    const { post, inbox } = setup();
    const response = await post("sign-in/magic-link", { email, name });
    expect(response.status).toBe(400);
    expect(inbox).toHaveLength(0);
  },
);

it("requires an explicit named signup, resumes the scan once and leaves existing names intact", async () => {
  const { deliver, visit, inbox, subjects, home } = setup();
  vi.useFakeTimers();
  const login = await deliver("sign-in/magic-link", { callbackURL: "/?scan=1" });
  expect(inbox).toHaveLength(0);
  const signup = await deliver("sign-in/magic-link", { name: "  נועה  ", callbackURL: "/?scan=1" });
  expect(signup).toEqual(login);
  expect(subjects).toEqual(["Create your Oddbird account"]);
  // Requesting a link is not enough to register an account.
  await deliver("sign-in/magic-link", {});
  expect(inbox).toHaveLength(1);
  const signedUp = await visit(inbox[0]);
  expect(signedUp.headers.get("location")).toBe(site + "/?scan=1");
  const cookie = sessionCookie(signedUp);
  const user = (await home(cookie))?.user;
  expect(user).toMatchObject({ name: "נועה", email });
  const retry = new URL((await visit(inbox[0])).headers.get("location")!);
  expect(retry.searchParams.get("login")).toBe("expired");
  expect(retry.searchParams.get("returnTo")).toBe("/?scan=1");

  await vi.advanceTimersByTimeAsync(61_000);
  await deliver("sign-in/magic-link", { name: "A different name", callbackURL: "/room/ABCD23" });
  expect(subjects[1]).toBe("Sign in to Oddbird");
  const signedIn = await visit(inbox[1]);
  expect(signedIn.headers.get("location")).toBe(site + "/room/ABCD23");
  expect((await home(sessionCookie(signedIn)))?.user).toEqual(user);
});

it("lets passwordless players set a first password and rejects login links after deletion", async () => {
  const { t, deliver, visit, inbox, home, post } = setup();
  vi.useFakeTimers();
  await deliver("sign-in/magic-link", { name: "Friend" });
  const original = sessionCookie(await visit(inbox[0]));
  const invitation = "/share/" + "a".repeat(64);
  await deliver("request-password-reset", { redirectTo: invitation });
  const fragment = new URLSearchParams(inbox[1].hash.slice(1));
  expect(fragment.get("returnTo")).toBe(invitation);
  expect(
    (await post("reset-password", { token: fragment.get("token"), newPassword: password })).ok,
  ).toBe(true);
  expect(await home(original)).toBeNull();
  const cookie = sessionCookie(await post("sign-in/email", { email, password }));
  await deliver("sign-in/magic-link", { callbackURL: invitation });
  expect(inbox[2].searchParams.get("callbackURL")).toBe(invitation);
  expect((await post("delete-user", { password }, cookie)).ok).toBe(true);
  await vi.advanceTimersByTimeAsync(10);
  await t.finishInProgressScheduledFunctions();
  const stale = await visit(inbox[2]);
  expect(stale.headers.get("location")).toContain("login=expired");
  expect(stale.headers.getSetCookie().some((s) => s.includes(".session_token="))).toBe(false);
}, 15000);
