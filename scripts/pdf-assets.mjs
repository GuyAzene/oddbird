// Keep PDF.js, its worker and its optional decoders on our own origin.
// Versioned paths keep an older open tab from loading a mismatched worker.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { version } from "pdfjs-dist/package.json" with { type: "json" };

export function preparePdfAssets() {
  const source = dirname(fileURLToPath(import.meta.resolve("pdfjs-dist/package.json")));
  const dest = join("static", "pdfjs", version);
  if (existsSync(join(dest, "pdf.min.mjs"))) return;
  mkdirSync(dest, { recursive: true });
  for (const path of ["LICENSE", "cmaps", "iccs", "standard_fonts", "wasm"]) {
    cpSync(join(source, path), join(dest, path), {
      recursive: true,
      filter: (name) => !name.includes("quickjs"),
    });
  }
  for (const file of ["pdf.worker.min.mjs", "pdf.min.mjs"]) {
    cpSync(join(source, "legacy/build", file), join(dest, file));
  }
}
