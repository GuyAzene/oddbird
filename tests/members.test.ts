/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { api } from "../convex/_generated/api";
import type { QueryCtx } from "../convex/_generated/server";
import { requireMember } from "../convex/members";
import schema from "../convex/schema";
import { presenceLifetime } from "../src/lib/presence";
import { mini } from "./fixtures/minis";
import { sample } from "./fixtures/newspaper";

vi.mock("../convex/auth", () => ({
  authComponent: {
    getAuthUser: async (ctx: QueryCtx) => ({ _id: (await ctx.auth.getUserIdentity())!.subject }),
  },
}));

const modules = import.meta.glob("../convex/**/*.ts");
const { rooms } = api;
const browser = "b".repeat(32);
const phone = "f".repeat(32);
const guestKey = "a".repeat(32);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function setup() {
  // Opening a room, moving and renewing two leases must not reread the board.
  const t = convexTest({ schema, modules, transactionLimits: { bytesRead: 3072 } });
  const code = await t.mutation(rooms.create, { puzzle: sample });
  const join = { code, token: browser, name: "נועה", cell: 1, signedIn: true };
  return {
    t,
    code,
    join,
    account: t.withIdentity({ subject: "account-one" }),
    second: t.withIdentity({ subject: "account-two" }),
    players: () => t.query(rooms.players, { code }),
    member: (token: string) => t.run((ctx) => requireMember(ctx, code, token)),
  };
}

it("renews and moves a live cursor using only its lease and room membership", async () => {
  const { t, account, join, players } = await setup();
  const id = await account.mutation(rooms.pulse, join);
  const membership = await t.run(({ db }) => db.query("members").unique());
  expect(membership?.playable?.byteLength).toBe(Math.ceil((sample.rows * sample.cols) / 8));
  expect(membership?.renewUntil).toBeGreaterThan(Date.now() + presenceLifetime);
  const pulse = { ...join, roomId: membership!.roomId };
  for (const cell of [join.cell, 3]) {
    await vi.advanceTimersByTimeAsync(20_000);
    await t.run(async (ctx) => {
      expect(await ctx.runMutation(rooms.pulse, { ...pulse, cell })).toBe(id);
      const usage = await ctx.meta.getTransactionMetrics();
      // convex-test counts the patch as another read. No sibling scan on a single device.
      expect(usage.documentsRead.used).toBeLessThanOrEqual(3);
      expect(usage.documentsWritten.used).toBeLessThanOrEqual(1);
      expect(usage.functionsScheduled.used).toBe(0);
    });
  }
  // A bitwise index alone would alias the last input to the first open cell.
  for (const cell of [0, -1, 1.5, sample.rows * sample.cols, 2 ** 32 + 1]) {
    await expect(t.mutation(rooms.pulse, { ...pulse, cell })).rejects.toThrow("open cell");
  }
  expect(await players()).toMatchObject([{ id, cell: 3 }]);
});

it("refreshes an older membership without letting another account claim its lease", async () => {
  const { t, account, second, join } = await setup();
  const id = await account.mutation(rooms.pulse, join);
  await t.run(async ({ db }) => {
    const member = await db.query("members").unique();
    await db.patch("members", member!._id, { playable: undefined, renewUntil: undefined });
  });
  await expect(second.mutation(rooms.pulse, join)).rejects.toThrow("Rejoin room");
  await expect(t.mutation(rooms.pulse, { ...join, cell: 0 })).rejects.toThrow("open cell");
  expect(await t.mutation(rooms.pulse, { ...join, cell: 3 })).toBe(id);
  const refreshed = await t.run(({ db }) => db.query("members").unique());
  expect(refreshed?.playable).toBeDefined();
  expect(refreshed?.renewUntil).toBeGreaterThan(Date.now());
});

it.each([false, true])(
  "checks the puzzle deadline before renewing a lease (letter added: %s)",
  async (edited) => {
    const { t, account, join, code, players, member } = await setup();
    const puzzle = await t.run(({ db }) => db.query("puzzles").unique());
    const deadline = puzzle!.expiresAt;
    // Jump without running cleanup, so the rows still exist exactly at expiry.
    vi.setSystemTime(deadline - presenceLifetime - 5_000);
    const id = await account.mutation(rooms.pulse, join);
    vi.setSystemTime(deadline - 10_000);
    if (edited) await t.mutation(rooms.write, { code, token: browser, cell: 1, value: "נ" });
    expect(await t.mutation(rooms.pulse, join)).toBe(id);
    vi.setSystemTime(deadline);
    if (edited) {
      expect(await member(browser)).toBe(id);
      expect(await t.mutation(rooms.pulse, join)).toBe(id);
      expect(await players()).toMatchObject([{ id, cell: 1 }]);
    } else {
      expect(await players()).toEqual([]);
      await expect(member(browser)).rejects.toThrow("Rejoin room");
      await expect(account.mutation(rooms.pulse, join)).rejects.toThrow();
    }
  },
);

it("refuses a stale room ID before and after joining a replacement room with the same code", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const owner = t.withIdentity({ subject: "owner" });
  const code = await owner.mutation(rooms.create, { puzzle: mini });
  const original = await t.query(rooms.open, { code });
  const guest = { code, token: browser, guestKey, name: "Ari", cell: 1 };
  const stale = { ...guest, roomId: original!.roomId };
  await t.mutation(rooms.pulse, stale);
  await owner.mutation(api.library.remove, { code });
  const next = await owner.mutation(rooms.create, { puzzle: mini });
  const replacement = await t.query(rooms.open, { code: next });
  const roomId = replacement!.roomId;
  await t.run(({ db }) => db.patch("rooms", roomId, { code }));
  await expect(t.mutation(rooms.pulse, stale)).rejects.toThrow();
  expect(await t.query(rooms.players, { code })).toEqual([]);

  // Even a valid token for the new room must not let an old tab edit its grid.
  await t.mutation(rooms.pulse, { ...guest, roomId });
  await expect(t.mutation(rooms.pulse, stale)).rejects.toThrow();
  const old = { code, roomId: stale.roomId };
  expect(await t.query(rooms.play, old)).toBeNull();
  await expect(
    t.mutation(rooms.write, { ...old, token: browser, cell: 1, value: "A" }),
  ).rejects.toThrow();
  await expect(
    t.mutation(rooms.setTentative, { ...old, token: browser, clue: 0, tentative: true }),
  ).rejects.toThrow();
  expect(await t.query(rooms.play, { code, roomId })).toEqual({ cells: "" });
  const current = { code, roomId, token: browser };
  await t.mutation(rooms.write, { ...current, cell: 1, value: "A" });
  await t.mutation(rooms.setTentative, { ...current, clue: 0, tentative: true });
  expect(await t.query(rooms.play, { code, roomId })).toEqual({ cells: " A", tentative: [0] });
});

it("merges an account's devices and assigns the cursor to the most recent move, even within one millisecond", async () => {
  const { t, account, join, code, players, member } = await setup();
  const id = await account.mutation(rooms.pulse, join);
  const other = { ...join, token: phone };
  expect(await account.mutation(rooms.pulse, { ...other, cell: null })).toBe(id);
  const visible = { id, cell: 1, name: "נועה", color: 0 };
  expect(await players()).toEqual([visible]);
  expect(await t.mutation(rooms.pulse, { ...other, cell: 3 })).toBe(id);
  expect(await players()).toEqual([{ ...visible, cell: 3 }]);
  await t.mutation(rooms.pulse, { ...join, cell: 7 });
  expect(await players()).toEqual([{ ...visible, cell: 7 }]);
  await vi.advanceTimersByTimeAsync(20_000);
  await t.mutation(rooms.pulse, { ...other, cell: 3 });
  expect(await players()).toEqual([{ ...visible, cell: 7 }]);
  expect(await member(phone)).toBe(id);
  expect(await member(browser)).toBe(id);
  await t.mutation(rooms.leave, { code, token: browser });
  expect(await players()).toEqual([{ ...visible, cell: 3 }]);
  await expect(member(browser)).rejects.toThrow("Rejoin room");
  await expect(t.mutation(rooms.pulse, join)).rejects.toThrow("Rejoin account");
  await t.mutation(rooms.leave, { code, token: phone });
  expect(await players()).toEqual([]);
  expect(await account.mutation(rooms.pulse, join)).toBe(id);
});

it("expires one device at a time and requires account verification to restore a signed-in lease", async () => {
  const { t, account, join, players, member } = await setup();
  const mobile = { ...join, token: phone, cell: 3 };
  const [a, b] = await Promise.all([
    account.mutation(rooms.pulse, join),
    account.mutation(rooms.pulse, mobile),
  ]);
  expect(a).toEqual(b);
  await vi.advanceTimersByTimeAsync(30_000);
  await t.mutation(rooms.pulse, join);
  await vi.advanceTimersByTimeAsync(16_000);
  await t.finishInProgressScheduledFunctions();
  expect(await players()).toEqual([{ id: a, name: "נועה", color: 0, cell: 1 }]);
  await expect(member(phone)).rejects.toThrow("Rejoin room");
  await expect(t.mutation(rooms.pulse, mobile)).rejects.toThrow("Rejoin account");
  expect(await account.mutation(rooms.pulse, mobile)).toBe(a);
  // A delayed scheduler must not extend the validity of a stale token.
  vi.setSystemTime(Date.now() + 46_000);
  await expect(member(phone)).rejects.toThrow("Rejoin room");
  await expect(t.mutation(rooms.pulse, mobile)).rejects.toThrow("Rejoin account");
  expect(await account.mutation(rooms.pulse, mobile)).toBe(a);
  expect(await players()).toEqual([{ id: a, name: "נועה", color: 0, cell: 3 }]);
});

it("accepts edits from either device and rejects edits with an expired tab token", async () => {
  const { t, account, join, code } = await setup();
  const id = await account.mutation(rooms.pulse, join);
  expect(await account.mutation(rooms.pulse, { ...join, token: phone, cell: 17 })).toBe(id);
  await t.mutation(rooms.write, { code, token: browser, cell: 1, value: "נ" });
  await t.mutation(rooms.write, { code, token: phone, cell: 17, value: "ו" });
  await t.mutation(rooms.setTentative, { code, token: phone, clue: 1, tentative: true });
  const state = await t.query(rooms.play, { code });
  expect(state).toEqual({ cells: " נ" + " ".repeat(16) + "ו", tentative: [1] });
  vi.setSystemTime(Date.now() + 46_000);
  await expect(
    t.mutation(rooms.write, { code, token: phone, cell: 17, value: "א" }),
  ).rejects.toThrow("Rejoin room");
  await expect(
    t.mutation(rooms.setTentative, { code, token: browser, clue: 1, tentative: false }),
  ).rejects.toThrow("Rejoin room");
  expect(await t.query(rooms.play, { code })).toEqual(state);
});

it("separates accounts and guests with identical names, hides identifiers, and scopes membership to each room", async () => {
  const { t, account, second, join, players, member, code } = await setup();
  const guest = { code, token: "1".repeat(32), name: join.name, guestKey, cell: 7 };
  const ids = [
    await account.mutation(rooms.pulse, join),
    await second.mutation(rooms.pulse, { ...join, token: phone }),
    await t.mutation(rooms.pulse, guest),
    await t.mutation(rooms.pulse, { ...guest, token: "2".repeat(32), guestKey: "c".repeat(32) }),
  ];
  expect(new Set(ids).size).toBe(4);
  expect(await t.mutation(rooms.pulse, { ...guest, token: "3".repeat(32) })).toBe(ids[2]);
  const visible = await players();
  expect(visible).toHaveLength(4);
  expect(new Set(visible.map((p) => p.color)).size).toBe(4);
  for (const p of visible) {
    expect(ids).toContain(p.id);
    expect(p).toEqual({ id: p.id, cell: p.cell, color: p.color, name: join.name });
  }
  await expect(member(guestKey)).rejects.toThrow("Rejoin room");
  await expect(member(ids[0])).rejects.toThrow("Rejoin room");
  const other = await t.mutation(rooms.create, { puzzle: sample });
  await expect(t.run((ctx) => requireMember(ctx, other, browser))).rejects.toThrow("Rejoin room");
  expect(await account.mutation(rooms.pulse, { ...join, code: other })).not.toBe(ids[0]);
  expect(await t.mutation(rooms.pulse, { ...guest, code: other })).not.toBe(ids[2]);
});

it("rejects forged sign-ins, ambiguous guest credentials and attempts to rebind active tokens", async () => {
  const { t, account, second, join, players, member, code } = await setup();
  const guest = { code, name: join.name, token: phone, guestKey, cell: 3 };
  await expect(t.mutation(rooms.pulse, join)).rejects.toThrow("Rejoin account");
  await expect(account.mutation(rooms.pulse, { ...join, guestKey })).rejects.toThrow();
  for (const invalid of ["", phone, "z".repeat(32), guestKey.slice(1)])
    await expect(t.mutation(rooms.pulse, { ...guest, guestKey: invalid })).rejects.toThrow();
  expect(await players()).toEqual([]);
  const user = await account.mutation(rooms.pulse, join);
  const visitor = await t.mutation(rooms.pulse, guest);
  await expect(second.mutation(rooms.pulse, join)).rejects.toThrow("Rejoin room");
  await expect(account.mutation(rooms.pulse, { ...join, token: phone })).rejects.toThrow(
    "Rejoin room",
  );
  await expect(t.mutation(rooms.pulse, { ...join, token: phone })).rejects.toThrow("Rejoin room");
  await expect(t.mutation(rooms.pulse, { ...guest, token: browser })).rejects.toThrow(
    "Rejoin room",
  );
  await expect(t.mutation(rooms.pulse, { ...guest, guestKey: "c".repeat(32) })).rejects.toThrow(
    "Rejoin room",
  );
  await expect(t.mutation(rooms.pulse, { ...join, signedIn: false })).rejects.toThrow(
    "Rejoin room",
  );
  await expect(t.mutation(rooms.pulse, { ...guest, guestKey: undefined })).rejects.toThrow(
    "Rejoin room",
  );
  expect(await member(browser)).toBe(user);
  expect(await member(phone)).toBe(visitor);
  const legacy = { code, name: "Lev", token: "0".repeat(32), cell: 1 };
  await t.mutation(rooms.pulse, legacy);
  await expect(member(legacy.token)).rejects.toThrow("Rejoin room");
  await expect(t.mutation(rooms.pulse, { ...legacy, guestKey })).rejects.toThrow("Rejoin room");
});

it("bounds the total number of leases even for a single member", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const code = await t.mutation(rooms.create, { puzzle: sample });
  const session = (n: number) => ({
    code,
    guestKey,
    name: "Noa",
    cell: 1,
    token: n.toString(16).padStart(32, "0"),
  });
  for (let n = 0; n < 32; n++) await t.mutation(rooms.pulse, session(n));
  expect(await t.query(rooms.players, { code })).toHaveLength(1);
  await expect(t.mutation(rooms.pulse, session(32))).rejects.toThrow("full");
  await t.mutation(rooms.leave, { code, token: session(0).token });
  await t.mutation(rooms.pulse, session(32));
  expect(await t.query(rooms.players, { code })).toHaveLength(1);
});
