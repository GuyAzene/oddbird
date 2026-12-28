import { getFunctionName } from "convex/server";
import { expect, it, vi } from "vite-plus/test";
import { connectRoom } from "../src/lib/realtime";

const client = vi.hoisted(() => ({
  query: vi.fn().mockResolvedValue({
    puzzle: { rows: 1, cols: 3, blocks: [], clues: [], title: "שלום" },
    groups: [],
    roomId: "room",
  }),
  mutation: vi.fn().mockResolvedValue("player"),
  onUpdate: vi.fn().mockReturnValue(() => {}),
  close: vi.fn(),
}));
vi.mock("convex/browser", () => ({
  ConvexClient: class {
    constructor() {
      return client;
    }
  },
}));

it("uses regular letters for incoming legacy updates, outbound edits and optimistic rendering", async () => {
  const publish = vi.fn();
  const session = await connectRoom("local", "ABCDEF", "חן", publish, vi.fn());
  try {
    for (const [ref, , update] of client.onUpdate.mock.calls) {
      if (getFunctionName(ref) === "rooms:play") update({ cells: "  ץ" });
      if (getFunctionName(ref) === "rooms:players") update([]);
    }
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ letters: { 2: "צ" } }));
    await session.write(2, "ם");
    const [, args, options] = client.mutation.mock.calls.at(-1)!;
    expect(args).toEqual({
      code: "ABCDEF",
      roomId: "room",
      cell: 2,
      value: "מ",
      token: expect.any(String),
    });
    const setQuery = vi.fn();
    options.optimisticUpdate({ getQuery: () => ({ cells: "  צ" }), setQuery });
    expect(setQuery.mock.calls[0][1]).toEqual({ code: "ABCDEF", roomId: "room" });
    expect(setQuery.mock.calls[0][2]).toEqual({ cells: "  מ" });
  } finally {
    session.close();
  }
});
