/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { api } from "../convex/_generated/api";
import type { QueryCtx } from "../convex/_generated/server";
import { requireMember } from "../convex/members";
import schema from "../convex/schema";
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
