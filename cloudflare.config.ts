import { bindings, defineConfig } from "cf/config";

export default defineConfig(() => ({
  worker: {
    name: "oddbird",
    // Workers Builds publishes code only. Keep the existing domain attachment
    // out of its deploy so the build token needs no zone permissions.
    ...(process.env.WORKERS_CI === "1" ? {} : { domains: ["oddbird.azene.co"] }),
    workersDev: true,
    compatibilityDate: "2026-12-17",
    env: {
      // OCR credentials are optional runtime secrets. Only the selected provider needs a key.
      IMPORTS: bindings.rateLimit({ namespace: "1001", simple: { limit: 8, period: 60 } }),
    },
  },
}));
