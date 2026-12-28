import { createCanvas } from "@napi-rs/canvas";
import type { TestConvex } from "convex-test";
import { expect } from "vite-plus/test";
import { api } from "../../convex/_generated/api";
import type schema from "../../convex/schema";
import type { Puzzle } from "../../src/lib/puzzle";
import { sample } from "./newspaper";

export const photo = createCanvas(32, 32).toDataURL("image/jpeg");

export function newspaperWithPhotos() {
  // Distinct JPEG dimensions make any swapped crops detectable.
  const keys = [...new Set(sample.clues.map(({ cell }) => String(cell)))];
  const sources = Object.fromEntries(
    keys.map((key, i) => [key, createCanvas(32 + i, 32).toDataURL("image/jpeg")]),
  );
  return { ...sample, sources };
}

// Verify both the payload on entry and each original JPEG after a full Print request.
export async function expectPhotos(
  t: TestConvex<typeof schema>,
  code: string,
  { sources = {}, ...board }: Puzzle,
  preview?: Record<string, string>,
) {
  const initial = preview ? { ...board, sources: preview } : board;
  expect(await t.query(api.rooms.load, { code })).toEqual(initial);
  const opened = await t.query(api.rooms.open, { code });
  if (!opened) throw new Error("Room did not open");
  expect(opened.puzzle).toEqual(initial);
  const keys = Object.keys(sources)
    .filter((key) => !preview?.[key])
    .sort();
  expect(opened.groups.flat().sort()).toEqual(keys);
  if (keys.length) {
    const files = await t.mutation(api.rooms.photos, {
      code,
      roomId: opened.roomId,
      groups: opened.groups.map((_, i) => i),
    });
    expect(Object.keys(files).sort()).toEqual(keys);
    for (const key of keys) {
      expect("data:image/jpeg;base64," + Buffer.from(files[key]).toString("base64"), key).toBe(
        sources[key],
      );
    }
  }
  return opened;
}
