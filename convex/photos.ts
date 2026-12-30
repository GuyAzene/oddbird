import { Base64, ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";

type Groups = Extract<Doc<"sources">, { groups: unknown }>["groups"];
type Images = Record<string, string>;
const prefix = "data:image/jpeg;base64,";
export const maxGroups = 8;

export function jpeg(bytes: ArrayBuffer) {
  return prefix + Base64.fromByteArray(new Uint8Array(bytes));
}

// Pack adjacent clues together. A big-endian byte length before each JPEG
// preserves the exact crop without keeping per-image sizes in the database.
function pack(images: Images, keys: string[]) {
  const chunks = keys.map((key) => Base64.toByteArray(images[key].slice(prefix.length)));
  const data = new Uint8Array(chunks.reduce((n, chunk) => n + 4 + chunk.length, 0));
  const view = new DataView(data.buffer);
  let offset = 0;
  for (const chunk of chunks) {
    view.setUint32(offset, chunk.length);
    data.set(chunk, offset + 4);
    offset += 4 + chunk.length;
  }
  return new Blob([data], { type: "application/octet-stream" });
}

export async function readGroups(ctx: MutationCtx, groups: Groups) {
  const result: Record<string, ArrayBuffer> = {};
  await Promise.all(
    groups.map(async ({ keys, file }) => {
      const blob = await ctx.storage.get(file);
      if (!blob) throw new ConvexError("The printed clues are unavailable.");
      const bytes = await blob.arrayBuffer();
      const view = new DataView(bytes);
      let offset = 0;
      for (const key of keys) {
        const end = offset + 4 + view.getUint32(offset);
        result[key] = bytes.slice(offset + 4, end);
        offset = end;
      }
      if (offset !== bytes.byteLength) throw new ConvexError("Incomplete printed clues.");
    }),
  );
  return result;
}

// Only the initial small clue is part of the board. A whole crossword page
// stays in its own file until someone actually asks for it.
export async function storePhotos(ctx: MutationCtx, images: Images, first: number | null) {
  const key = String(first);
  const data = images[key]?.slice(prefix.length);
  const preview =
    data && Base64.byteLength(data) <= 8192
      ? { key, bytes: Base64.toByteArray(data).slice().buffer }
      : undefined;
  // The board needs its pictures even in typed mode. Fetch them together
  // without pulling in a batch of printed text or a full crossword page.
  const pictures: string[] = [];
  const keys: string[] = [];
  for (const k of Object.keys(images)) {
    if (k === "page" || k === preview?.key) continue;
    (k.startsWith("pic") ? pictures : keys).push(k);
  }
  const size = Math.ceil(
    keys.length / (maxGroups - Number(!!images.page) - Number(!!pictures.length)),
  );
  const batches: string[][] = [];
  for (let i = 0; i < keys.length; i += size) batches.push(keys.slice(i, i + size));
  if (pictures.length) batches.push(pictures);
  if (images.page) batches.push(["page"]);
  const groups = await Promise.all(
    batches.map(async (keys) => ({
      keys,
      file: await ctx.storage.store(pack(images, keys)),
    })),
  );
  return { groups, preview };
}

// One private photo set per transaction, regardless of how many rooms share it.
// Check every stored byte before replacing the old source document.
export const migratePage = internalMutation({
  args: { cursor: v.union(v.null(), v.string()), dryRun: v.boolean() },
  handler: async (ctx, { cursor, dryRun }) => {
    const page = await ctx.db.query("puzzles").paginate({ cursor, numItems: 1 });
    const meta = page.page[0];
    const old = meta?.photos && !meta.deleting ? await ctx.db.get("sources", meta.photos) : null;
    const matched = old && "images" in old ? 1 : 0;
    if (!dryRun && old && "images" in old) {
      const board = await ctx.db.get("boards", meta.board);
      if (!board) throw new Error("Missing board during photo migration");
      const { groups, preview } = await storePhotos(ctx, old.images, board.puzzle.clues[0]?.cell);
      const restored = await readGroups(ctx, groups);
      if (preview) restored[preview.key] = preview.bytes;
      for (const [key, image] of Object.entries(old.images)) {
        if (!restored[key] || jpeg(restored[key]) !== image)
          throw new Error("Photo verification failed");
      }
      await ctx.db.replace("sources", old._id, { code: old.code, groups });
      if (preview) await ctx.db.patch("boards", board._id, { preview });
    }
    return { scanned: page.page.length, matched, cursor: page.isDone ? null : page.continueCursor };
  },
});

export const migrate = internalAction({
  args: { dryRun: v.boolean() },
  handler: async (
    ctx,
    { dryRun },
  ): Promise<{ scanned: number; matched: number; updated: number }> => {
    let cursor: string | null = null;
    let scanned = 0;
    let matched = 0;
    do {
      const page: { scanned: number; matched: number; cursor: string | null } =
        await ctx.runMutation(internal.photos.migratePage, { cursor, dryRun });
      scanned += page.scanned;
      matched += page.matched;
      cursor = page.cursor;
    } while (cursor !== null);
    return { scanned, matched, updated: dryRun ? 0 : matched };
  },
});
