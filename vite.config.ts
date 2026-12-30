import { defineConfig } from "vite-plus";
import { sveltekit } from "@sveltejs/kit/vite";
import adapter from "@sveltejs/adapter-cloudflare";
import { preparePdfAssets } from "./scripts/pdf-assets.mjs";

preparePdfAssets();
export default defineConfig({
  plugins: process.env.VITEST ? [] : [sveltekit({ adapter: adapter({ remoteBindings: false }) })],
  // Use the local backend's guest seeding rules for in-memory room fixtures.
  test: { env: { CONVEX_CLOUD_URL: "http://127.0.0.1:3210" } },
  fmt: {
    svelte: true,
    ignorePatterns: [
      "convex/_generated/**",
      "**/AGENTS.md",
      "**/CLAUDE.md",
      ".cloudflare/**",
      "output/**",
      ".svelte-kit/**",
    ],
  },
  lint: {
    ignorePatterns: ["convex/_generated/**", ".cloudflare/**", "output/**", ".svelte-kit/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
