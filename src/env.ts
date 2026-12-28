import { defineEnvVars } from "@sveltejs/kit/env";
export const variables = defineEnvVars({
  PUBLIC_CONVEX_URL: { public: true, static: true, schema: (value) => value ?? "" },
  PUBLIC_CONVEX_SITE_URL: { public: true, static: true, schema: (value) => value ?? "" },
  OCR_PROVIDER: { schema: (value) => value ?? "" },
  ANTHROPIC_API_KEY: { schema: (value) => value ?? "" },
  ANTHROPIC_MODEL: { schema: (value) => value ?? "" },
  OPENROUTER_API_KEY: { schema: (value) => value ?? "" },
  OPENROUTER_MODEL: { schema: (value) => value ?? "" },
});
