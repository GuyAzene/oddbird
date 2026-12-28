import { defineConfig } from "vite-plus";
import { sveltekit } from "@sveltejs/kit/vite";
import adapter from "@sveltejs/adapter-cloudflare";

export default defineConfig({
  plugins: process.env.VITEST ? [] : [sveltekit({ adapter: adapter({ remoteBindings: false }) })],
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
