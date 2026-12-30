import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const images = v.record(v.string(), v.string());
const kind = v.union(v.literal("arrowword"), v.literal("crossword"));
const grid = v.object({
  title: v.string(),
  rows: v.number(),
  cols: v.number(),
  direction: v.union(v.literal("ltr"), v.literal("rtl")),
  kind,
  blocks: v.array(v.number()),
  pictures: v.optional(v.array(v.object({ cell: v.number(), rows: v.number(), cols: v.number() }))),
  clues: v.array(
    v.object({
      cell: v.union(v.number(), v.null()),
      start: v.number(),
      dir: v.union(v.literal("left"), v.literal("right"), v.literal("up"), v.literal("down")),
      text: v.string(),
      number: v.optional(v.number()),
      uncertain: v.optional(v.boolean()),
    }),
  ),
});
export const puzzle = grid.extend({ sources: v.optional(images) });
export const answerState = v.object({
  cells: v.string(),
  tentative: v.optional(v.array(v.number())),
});

export default defineSchema({
  // One bounded ledger per account. The Worker sends only part numbers and
  // opaque upload IDs. No image data or OCR output belongs in this table.
  scanUsage: defineTable({
    owner: v.string(),
    scans: v.array(
      v.object({
        id: v.string(),
        started: v.number(),
        mode: v.union(v.literal("layout"), v.literal("crossword"), v.literal("sheet")),
        parts: v.number(),
        seen: v.bytes(),
        reviews: v.number(),
      }),
    ),
  }).index("by_owner", ["owner"]),
  // A puzzle owns exactly one board and optional photo set. Separating those
  // large documents keeps library subscriptions and activity writes small.
  puzzles: defineTable({
    board: v.id("boards"),
    // Zero until the uploader first edits the title or a definition.
    revision: v.optional(v.number()),
    photos: v.optional(v.id("sources")),
    title: v.string(),
    rows: v.number(),
    cols: v.number(),
    kind,
    total: v.number(),
    clueCount: v.optional(v.number()),
    // One bit per physical square. Older puzzles acquire it on first use.
    playable: v.optional(v.bytes()),
    // Earliest cleanup check. Individual rooms can extend this deadline.
    expiresAt: v.number(),
    shareToken: v.optional(v.string()),
    deleting: v.optional(v.boolean()),
  })
    .index("by_expiry", ["expiresAt"])
    .index("by_share", ["shareToken"]),
  boards: defineTable({
    puzzle: grid,
    preview: v.optional(v.object({ key: v.string(), bytes: v.bytes() })),
  }),
  sources: defineTable(
    v.union(
      v.object({ code: v.optional(v.string()), images }),
      v.object({
        code: v.optional(v.string()),
        groups: v.array(v.object({ keys: v.array(v.string()), file: v.id("_storage") })),
      }),
    ),
  ).index("by_code", ["code"]),
  rooms: defineTable(
    v.union(
      // Pre-library rooms stay playable while the cleanup job migrates them.
      v.object({ code: v.string(), puzzle: grid }),
      v.object({
        code: v.string(),
        puzzleId: v.id("puzzles"),
        holder: v.optional(v.string()),
        canShare: v.boolean(),
        filled: v.number(),
        answers: v.optional(v.id("answers")),
        lastPlayed: v.number(),
        // Only a real letter change renews a copy, never opening an invite.
        renewUntil: v.optional(v.number()),
      }),
    ),
  )
    .index("by_code", ["code"])
    .index("by_holder_activity", ["holder", "lastPlayed"])
    .index("by_puzzle_holder", ["puzzleId", "holder"])
    .index("by_puzzle_renewal", ["puzzleId", "renewUntil"]),
  // A room code can be reused after deletion. Bookmarks follow only the
  // original room, and never make the viewer a holder of the puzzle.
  joinedRooms: defineTable({
    roomId: v.id("rooms"),
    viewer: v.string(),
    lastPlayed: v.number(),
  })
    .index("by_roomId_and_viewer", ["roomId", "viewer"])
    .index("by_viewer_and_lastPlayed", ["viewer", "lastPlayed"]),
  // Keep letters and tentative words out of library and presence reads.
  answers: defineTable(answerState),
  members: defineTable({
    roomId: v.id("rooms"),
    owner: v.string(),
    // Only set once the room has verified there are no sibling leases.
    solo: v.optional(v.boolean()),
    // Immutable grid and a conservative deadline for validating a live cursor.
    playable: v.optional(v.bytes()),
    renewUntil: v.optional(v.number()),
  })
    .index("by_room_owner", ["roomId", "owner"])
    .index("by_owner", ["owner"]),
  letters: defineTable({
    code: v.string(),
    cell: v.number(),
    value: v.string(),
  }).index("by_code_cell", ["code", "cell"]),
  players: defineTable({
    code: v.string(),
    token: v.string(),
    member: v.optional(v.id("members")),
    moved: v.optional(v.number()),
    name: v.string(),
    color: v.number(),
    cell: v.union(v.number(), v.null()),
    expires: v.number(),
  })
    .index("by_code_token", ["code", "token"])
    .index("by_member", ["member"]),
});
