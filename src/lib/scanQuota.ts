export const scanLimit = 20;
export const reviewLimit = 8;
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
  if (review) return (mode === "detail" || mode === "sheet") && parts === 1 && part < reviewLimit;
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
