import {
  OCR_PROVIDER,
  ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL,
  OPENROUTER_API_KEY,
  OPENROUTER_MODEL,
} from "$app/env/private";
import { recognizeWithAnthropic, recognizeWithOpenRouter, type ReadMode } from "./vision";

// Pick one recipient before accepting a scan. Never send a failed request to a second service.
export function puzzleReader() {
  switch (OCR_PROVIDER.trim().toLowerCase() || "anthropic") {
    case "anthropic": {
      const key = ANTHROPIC_API_KEY.trim();
      if (!key) return null;
      return {
        name: "Anthropic",
        read: (mode: ReadMode, image: string) =>
          recognizeWithAnthropic(key, mode, image, ANTHROPIC_MODEL),
      };
    }
    case "openrouter": {
      const key = OPENROUTER_API_KEY.trim();
      if (!key) return null;
      return {
        name: "OpenRouter",
        read: (mode: ReadMode, image: string) =>
          recognizeWithOpenRouter(key, mode, image, OPENROUTER_MODEL),
      };
    }
    default:
      return null;
  }
}
