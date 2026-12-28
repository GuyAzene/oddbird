import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { file, site } from "./local.mjs";

function convexEnv(args, input) {
  const result = spawnSync("vp", ["exec", "convex", "env", ...args, "--env-file", file], {
    encoding: "utf8",
    input,
  });
  if (result.status !== 0) {
    // Never echo a failed command's stdin or diagnostic containing a secret.
    throw new Error("Convex setup failed. Check that vp run start is running in this checkout.");
  }
  return result.stdout;
}

const names = new Set(convexEnv(["list", "--names-only"]).trim().split(/\s+/));
const missing = [];
if (!names.has("SITE_URL")) missing.push("SITE_URL=" + site);
if (!names.has("BETTER_AUTH_SECRET")) {
  missing.push("BETTER_AUTH_SECRET=" + randomBytes(32).toString("hex"));
}
// A bulk set without --force also protects against concurrent initialization.
if (missing.length) convexEnv(["set"], missing.join("\n") + "\n");
console.log("Local account settings are ready. Open " + site + " when Vite starts.");
