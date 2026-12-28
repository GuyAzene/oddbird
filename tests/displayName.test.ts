import { afterEach, expect, it, vi } from "vite-plus/test";
import { displayName } from "../src/lib/displayName";
import { name, saveName } from "../src/lib/profile";

afterEach(() => vi.unstubAllGlobals());

function mockStorage() {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  return data;
}

it("requires a visible name and preserves the player's spelling", () => {
  for (const value of [
    undefined,
    null,
    "",
    "  ",
    "\u200b\u200f\u2800",
    " Guest ",
    "GUE\u200bST",
    "a".repeat(33),
  ]) {
    expect(displayName(value)).toBe("");
  }
  expect(displayName("  חֵן  ")).toBe("חֵן");
  expect(displayName("Jane Guest")).toBe("Jane Guest");
  expect(displayName("👩‍🚀")).toBe("👩‍🚀");
  expect(displayName("א".repeat(32))).toBe("א".repeat(32));
});

it("ignores the old automatic Guest name in either storage format", () => {
  const data = mockStorage();
  expect(name()).toBe("");
  saveName("  ");
  expect(data.size).toBe(0);
  data.set("multiarrow.name", "Guest");
  expect(name()).toBe("");
  data.set("oddbird.name", "guest");
  expect(name()).toBe("");
  saveName("  Noa  ");
  saveName("Guest");
  expect(name()).toBe("Noa");
});

it("uses the account name if its saved nickname is missing or a placeholder", () => {
  const data = mockStorage();
  const account = { id: "user", name: "טל" };
  saveName("Noa");
  expect(name(account)).toBe("טל");
  data.set("oddbird.user.name", "Guest");
  expect(name(account)).toBe("טל");
  expect(name({ ...account, name: "Guest" })).toBe("");
  saveName("Tali", account.id);
  expect(name(account)).toBe("Tali");
  expect(name()).toBe("Noa");
});
