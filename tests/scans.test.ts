/// <reference types="vite/client" />
import { register } from "@convex-dev/better-auth/test";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import type { ScanPart, ScanUsage } from "../src/lib/scanQuota";
import { mini } from "./fixtures/minis";
import { photo } from "./fixtures/photos";

const modules = import.meta.glob("../convex/**/*.ts");
const origin = "https://oddbird.example";
const january = Date.UTC(2027, 0, 1);
const hour = 60 * 60 * 1000;

function upload(owner = "owner"): ScanPart {
  return { owner, scanId: crypto.randomUUID(), mode: "sheet", part: 0, parts: 4 };
}

function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(january - hour);
  const t = convexTest({ schema, modules, transactionLimits: true });
  const claim = (input: ScanPart) => t.mutation(internal.scans.claim, input);
  return { t, claim };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function signedInReader() {
  vi.stubEnv("SITE_URL", origin);
  vi.stubEnv("CONVEX_CLOUD_URL", "https://test.convex.cloud");
  vi.stubEnv("CONVEX_SITE_URL", "https://test.convex.site");
  vi.stubEnv("BETTER_AUTH_SECRET", crypto.randomUUID() + crypto.randomUUID());
  vi.stubEnv("RESEND_API_KEY", undefined);
  const t = convexTest({ schema, modules });
  register(t);
  const post = (path: string, body: unknown, cookie = "") =>
    t.fetch(path, {
      method: "POST",
      headers: { origin, "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    });
  const signup = await post("/api/auth/sign-up/email", {
    name: "Robin",
    email: "robin@example.com",
    password: "local-test-only",
  });
  const cookie = signup.headers
    .getSetCookie()
    .find((c) => c.includes(".session_token="))!
    .split(";")[0];
  const { user, session } = (await (
    await t.fetch("/api/auth/get-session", { headers: { cookie } })
  ).json()) as { user: { id: string }; session: { id: string } };
  const authenticated = t.withIdentity({ subject: user.id, sessionId: session.id });
  return { t, authenticated, cookie, post, user };
}

it("requires a signed-in host to upload a puzzle while guests can join and write", async () => {
  const { t, authenticated } = await signedInReader();
  vi.useFakeTimers();
  const puzzle = { ...mini, sources: { page: photo } };
  await expect(t.mutation(api.rooms.create, { puzzle })).rejects.toThrow("Sign in");
  await expect(t.mutation(api.rooms.create, { puzzle: mini })).rejects.toThrow("Sign in");
  const code = await authenticated.mutation(api.rooms.create, { puzzle });
  const room = await t.query(api.rooms.open, { code });
  if (!room) throw new Error("Guests must be able to open an invitation");
  const cursor = { code, roomId: room.roomId, cell: 1, token: "a".repeat(32) };
  await t.mutation(api.rooms.pulse, { ...cursor, name: "Robin", guestKey: "b".repeat(32) });
  await t.mutation(api.rooms.write, { ...cursor, value: "R" });
  expect(await authenticated.query(api.rooms.letters, { code })).toEqual([{ cell: 1, value: "R" }]);
  vi.clearAllTimers();
});

it("does not permit guest seeding when the backend URL is missing", async () => {
  vi.stubEnv("CONVEX_CLOUD_URL", undefined);
  const t = convexTest({ schema, modules });
  await expect(t.mutation(api.rooms.create, { puzzle: mini })).rejects.toThrow("Sign in");
});

it("authorizes each OCR part with a real session and scopes the count to that account", async () => {
  const { t, authenticated, cookie, post, user } = await signedInReader();
  const path = "/account/scan";
  await expect(t.query(api.scans.usage)).rejects.toThrow("Sign in");
  expect((await post(path, upload())).status).toBe(401);
  const scan = upload(user.id);
  expect((await post(path, upload("someone-else"), cookie)).status).toBe(401);
  expect((await post(path, { ...scan, part: -1 }, cookie)).status).toBe(400);
  expect(await authenticated.query(api.scans.usage)).toMatchObject({ used: 0 });
  const first = await post(path, scan, cookie);
  expect(first.status).toBe(200);
  expect(first.headers.get("cache-control")).toBe("private, no-store");
  const usage = (await first.json()) as ScanUsage;
  expect(usage).toEqual({ used: 1, limit: 20, resetAt: expect.any(Number) });
  expect((await post(path, scan, cookie)).status).toBe(409);
  expect(await authenticated.query(api.scans.usage)).toEqual(usage);
  expect(await (await t.fetch("/account/home", { headers: { cookie } })).json()).toMatchObject({
    scans: usage,
  });

  for (let i = 1; i < 20; i++) await t.mutation(internal.scans.claim, upload(user.id));
  const denied = await post(path, upload(user.id), cookie);
  expect(denied.status).toBe(429);
  expect(await denied.json()).toEqual({ ...usage, used: 20 });
  expect((await post("/api/auth/sign-out", {}, cookie)).status).toBe(200);
  expect((await post(path, { ...scan, part: 1 }, cookie)).status).toBe(401);
  await expect(authenticated.query(api.scans.usage)).rejects.toThrow();
});

it("counts parallel sheets once and rejects duplicate, out-of-range or changed batches", async () => {
  const { t, claim } = setup();
  const scan = { ...upload(), parts: 134 };
  const accepted = await Promise.all([133, 2, 0, 1].map((part) => claim({ ...scan, part })));
  for (const result of accepted)
    expect(result).toEqual({ status: 200, usage: { used: 1, limit: 20, resetAt: january } });
  expect((await claim({ ...scan, part: 133 })).status).toBe(409);
  expect((await claim({ ...scan, parts: 9, part: 8 })).status).toBe(409);
  expect((await claim({ ...scan, mode: "layout", parts: 1 })).status).toBe(409);
  for (const invalid of [{ part: 134 }, { parts: 135 }, { part: 0.25 }, { scanId: "bad" }])
    expect((await claim({ ...scan, ...invalid })).status).toBe(400);
  const race = await Promise.all([claim({ ...scan, part: 8 }), claim({ ...scan, part: 8 })]);
  expect(race.map((s) => s.status).sort((a, b) => a - b)).toEqual([200, 409]);
  const ledger = await t.run(({ db }) => db.query("scanUsage").unique());
  expect(ledger?.scans).toHaveLength(1);
  expect(ledger?.scans[0].seen.byteLength).toBe(17);
});

it("admits one final scan across devices while allowing all parts of the 20th puzzle", async () => {
  const { t, claim } = setup();
  for (let i = 0; i < 19; i++) await claim(upload());
  const last = [upload(), upload()];
  const race = await Promise.all(last.map(claim));
  expect(race.map((s) => s.status).sort((a, b) => a - b)).toEqual([200, 429]);
  const winner = last[race.findIndex((s) => s.status === 200)];
  expect(await claim({ ...winner, part: 1 })).toEqual({
    status: 200,
    usage: { used: 20, limit: 20, resetAt: january },
  });
  expect((await claim({ ...winner, owner: "friend" })).usage?.used).toBe(1);
  await t.mutation(internal.cleanup.removeAccount, { userId: "owner" });
  const remaining = await t.run(({ db }) => db.query("scanUsage").unique());
  expect(remaining?.owner).toBe("friend");
});

it("bounds close-ups and rereads independently of initial parts, with no extra scan charge", async () => {
  const { claim } = setup();
  const scan = upload();
  const detail = { ...scan, mode: "detail" as const, review: true, parts: 1 };
  expect((await claim(detail)).status).toBe(409);
  expect((await claim(scan)).usage?.used).toBe(1);
  for (let part = 0; part < 8; part++) {
    const result = await claim({ ...detail, part, mode: part % 2 ? "detail" : "sheet" });
    expect(result).toMatchObject({ status: 200, usage: { used: 1 } });
  }
  expect((await claim(detail)).status).toBe(409);
  expect((await claim({ ...detail, part: 8 })).status).toBe(400);
  const crossword = { ...upload(), mode: "crossword" as const, parts: 1 };
  expect((await claim(crossword)).usage?.used).toBe(2);
  expect((await claim({ ...crossword, mode: "sheet", review: true })).status).toBe(409);
});

it.each(["crossword", "layout"] as const)(
  "allows only one automatic %s page reread in the matching scan and shared review budget",
  async (mode) => {
    const { claim } = setup();
    const scan = { ...upload(), mode, parts: 1 };
    const review = { ...scan, review: true };
    expect((await claim(review)).status).toBe(409);
    expect((await claim(scan)).usage?.used).toBe(1);
    expect(
      (await claim({ ...review, mode: mode === "layout" ? "crossword" : "layout" })).status,
    ).toBe(409);
    expect(await claim(review)).toMatchObject({ status: 200, usage: { used: 1 } });
    expect((await claim(review)).status).toBe(409);
    expect((await claim({ ...review, part: 1 })).status).toBe(400);
    expect((await claim({ ...review, mode: "detail" })).status).toBe(409);
    expect((await claim({ ...review, mode: "detail", part: 1 })).status).toBe(200);
  },
);

it("resets at midnight UTC without charging twice for a puzzle spanning the new year", async () => {
  const { t, claim } = setup();
  vi.setSystemTime(january - 10);
  const scan = upload();
  for (let i = 0; i < 19; i++) await claim(upload());
  expect((await claim(scan)).usage).toEqual({ used: 20, limit: 20, resetAt: january });
  vi.setSystemTime(january);
  expect((await claim({ ...scan, part: 1 })).usage).toEqual({
    used: 0,
    limit: 20,
    resetAt: Date.UTC(2027, 1, 1),
  });
  expect((await claim(upload())).usage?.used).toBe(1);
  vi.setSystemTime(january + hour);
  expect((await claim({ ...scan, part: 2 })).status).toBe(409);
  expect((await claim(upload())).usage?.used).toBe(2);
  const ledger = await t.run(({ db }) => db.query("scanUsage").unique());
  expect(ledger?.scans).toHaveLength(2);
});
