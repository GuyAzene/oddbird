import { it, expect, vi } from "vite-plus/test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sample } from "../../tests/fixtures/newspaper.ts";
import { labels, score, paired, typography, structure } from "./measure.mjs";
import { textPattern, imagePattern } from "./positions.mjs";
import { pageData, segments } from "./page.mjs";

it("counts missing, duplicate and switched definitions by printed path", () => {
  const clues = structuredClone(sample.clues);
  const [first, a, b] = clues;
  [a.text, b.text] = [b.text, a.text];
  const result = score(sample, [...clues.slice(1), b]);
  expect(first.cell).toBe(0);
  expect(result.wrong).toEqual([1, 2, 3]);
  expect(result.missing).toBe(1);
  expect(result.extras).toBe(1);
  expect(result.silent).toEqual([2, 3]);
  expect(paired(sample, clues, clues).sameWrong).toEqual([2, 3]);
});

it("requires a complete local reference before scoring Hebrew scans", () => {
  const dir = mkdtempSync(join(tmpdir(), "oddbird-ocr-"));
  try {
    vi.stubEnv("REFERENCE_HEBREW", undefined);
    expect(() => labels("phone")).toThrow("REFERENCE_HEBREW");
    expect(labels("english").direction).toBe("ltr");
    const file = join(dir, "clues.json");
    vi.stubEnv("REFERENCE_HEBREW", file);
    writeFileSync(file, "broken private text");
    expect(() => labels("screen")).toThrow(
      /^Could not read REFERENCE_HEBREW as a local JSON file\.$/,
    );
    writeFileSync(file, '["incomplete"]');
    expect(() => labels("phone")).toThrow("96 nonempty strings");
    const texts = sample.clues.map((_, i) => "test " + i);
    writeFileSync(file, JSON.stringify(texts));
    const reference = labels("screen");
    expect(reference).toEqual(labels("phone"));
    expect(reference.clues.map((clue) => clue.text)).toEqual(texts);
    expect(reference.clues[0]).toEqual({ ...sample.clues[0], text: texts[0] });
    expect(sample.clues[0].text).not.toBe(texts[0]);
  } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("preserves Hebrew marks, symbol identity, blank order and count", () => {
  expect(typography("גן־ילדים")).toBe(typography("גן-ילדים"));
  expect(typography("אוֹר")).not.toBe(typography("אור"));
  expect(typography("≈")).not.toBe(typography("="));
  expect(textPattern("הרים __")).toBe("T_");
  expect(textPattern("__ מתוק")).toBe("_T");
  expect(textPattern("לילה טוב __ __")).toBe("T__");
  expect(textPattern("this _ _ thing")).toBe("T_T");
  expect(textPattern("“__ if!”")).toBe("T_T");
});

it("reconciles stored metrics with the per-call and per-clue evidence", () => {
  const data = JSON.parse(readFileSync(new URL("./results.json", import.meta.url), "utf8"));
  const calls = Object.values(data.runs).flatMap((r) => r.requests);
  expect(calls).toHaveLength(data.requests);
  expect(calls.reduce((v, r) => v + r.cost, 0)).toBeCloseTo(data.reportedCostUsd, 5);
  for (const run of Object.values(data.runs)) {
    const r = run.result;
    expect(r.exact + r.wrong.length).toBe(r.total);
    expect(r.typographyEquivalent + r.content.length).toBe(r.total);
    expect(r.wrong.filter((i) => !r.review.includes(i))).toEqual(r.silent);
    expect(r.content.filter((i) => !r.review.includes(i))).toEqual(r.silentContent);
    expect(run.requests.every((q) => !q.unexpectedIdCount && !q.missingIdCount)).toBe(true);
  }
});
for (const [page, key] of [
  ["screen", "REFERENCE_SCREEN"],
  ["phone", "REFERENCE_PRINT"],
  ["english", "REFERENCE_ENGLISH"],
]) {
  it.runIf(!!process.env[key] && (page === "english" || !!process.env.REFERENCE_HEBREW))(
    "compares printed lines with logical blank positions on " + page,
    async () => {
      const data = await pageData(page);
      expect(structure(page, data.scan).ok).toBe(true);
      const items = segments(data);
      const reference = labels(page);
      expect(items).toHaveLength(reference.clues.length);
      for (const { arrow, id, crop } of items) {
        const c = reference.clues[id - 1];
        expect(c).toMatchObject(arrow);
        expect(imagePattern(crop, data.scan.direction), String(id)).toBe(textPattern(c.text));
      }
    },
  );
}
