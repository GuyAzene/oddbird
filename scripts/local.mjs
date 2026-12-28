import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Setup and sample rooms belong to this checkout's anonymous backend only.
export const site = "http://127.0.0.1:5173";
export const file = ".env.local";
const local = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
export const url = local.PUBLIC_CONVEX_URL;
if (
  !local.CONVEX_DEPLOYMENT?.startsWith("anonymous:") ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(url ?? "") ||
  [local, process.env].some(
    (env) =>
      env.CONVEX_DEPLOY_KEY || env.CONVEX_SELF_HOSTED_URL || env.CONVEX_SELF_HOSTED_ADMIN_KEY,
  ) ||
  (process.env.CONVEX_DEPLOYMENT && process.env.CONVEX_DEPLOYMENT !== local.CONVEX_DEPLOYMENT)
) {
  throw new Error("Start an anonymous local backend with vp run start first.");
}
