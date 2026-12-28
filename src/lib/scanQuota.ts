import { directions, type Direction } from "./puzzle";

export const scanLimit = 20;
export const reviewLimit = 8;
export type ReviewTarget = { index: number; dir: Direction };

// Numbered clues and fallback layouts don't have individual crops. Only send
// printed locations to the reader, never client-authored instructions.
export function validTargets(input: unknown): input is ReviewTarget[] {
  return (
    Array.isArray(input) &&
    input.length > 0 &&
    input.length <= 192 &&
    input.every(
      (t) =>
        Number.isInteger(t?.index) && t.index >= 0 && t.index <= 1600 && directions.includes(t.dir),
    )
  );
}
export type ScanUsage = { used: number; limit: number; resetAt: number };
export type ScanPart = {
  scanId: string;
  owner: string;
  mode: "sheet" | "layout" | "crossword" | "detail";
  part: number;
  parts: number;
  review?: boolean;
};

// A 40 × 40 grid has at most two clue slots per square, 24 per sheet.
const maxSheets = Math.ceil((40 * 40 * 2) / 24);
export function validScanPart(input: unknown): input is ScanPart {
  if (!input || typeof input !== "object") return false;
  const { scanId, owner, mode, part, parts, review } = input as ScanPart;
  if (
    typeof scanId !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(scanId) ||
    typeof owner !== "string" ||
    !owner ||
    owner.length > 128 ||
    !Number.isInteger(part) ||
    part < 0 ||
    !Number.isInteger(parts) ||
    parts < 1 ||
    (review !== undefined && typeof review !== "boolean")
  )
    return false;
  if (review) {
    if (parts !== 1) return false;
    if (mode === "layout" || mode === "crossword") return part === 0;
    return (mode === "detail" || mode === "sheet") && part < reviewLimit;
  }
  if (mode === "sheet") return parts <= maxSheets && part < parts;
  return (mode === "crossword" || mode === "layout") && parts === 1 && part === 0;
}

export class ScanAccessError extends Error {
  constructor(
    public status: number,
    message: string,
    public usage?: ScanUsage,
  ) {
    super(message);
  }
}
