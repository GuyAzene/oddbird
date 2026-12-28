import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { recognizeWithOpenRouter, type ReadMode } from "../src/lib/server/vision";
import { POST } from "../src/routes/api/read/+server";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("$app/env/public", () => ({ PUBLIC_CONVEX_SITE_URL: "https://app.convex.site" }));
const privateEnv = vi.hoisted(() => ({
  OCR_PROVIDER: "",
  ANTHROPIC_API_KEY: "",
  ANTHROPIC_MODEL: "",
  OPENROUTER_API_KEY: "",
  OPENROUTER_MODEL: "",
}));
vi.mock("$app/env/private", () => privateEnv);

const image = "data:image/jpeg;base64,/9j/2Q==";
const provider = vi.fn<typeof fetch>();
beforeEach(() => {
  privateEnv.OCR_PROVIDER = "";
  privateEnv.ANTHROPIC_API_KEY = "direct-test";
  privateEnv.ANTHROPIC_MODEL = "";
  privateEnv.OPENROUTER_API_KEY = "test-only";
  privateEnv.OPENROUTER_MODEL = "";
  provider.mockReset();
  vi.stubGlobal("fetch", (url: string, options?: RequestInit) =>
    url === "https://app.convex.site/account/scan"
      ? Promise.resolve(Response.json({ used: 1, limit: 20, resetAt: Date.UTC(2030, 0, 1) }))
      : provider(url, options),
  );
});
afterEach(() => vi.unstubAllGlobals());

function result(data: unknown) {
  return Response.json({
    choices: [{ message: { content: JSON.stringify(data) } }],
    usage: { cost: 0.01 },
  });
}

function sentBody() {
  const body = provider.mock.calls[0][1]?.body;
  if (typeof body !== "string") throw new Error("Expected a JSON request body");
  return JSON.parse(body);
}

// Only the image model sees which fragments actually touch a printed line end.
function checkWrapInstructions(system: string, task: string) {
  expect(system).toContain("מחשבים");
  expect(system).toContain("בית-ספר");
  expect(system).toContain("תל־אביב");
  expect(system).toMatch(/ambiguous.*keep.*uncertain/i);
  expect(system + task).not.toMatch(
    /each line break as a space|join (its )?wrapped lines with spaces/i,
  );
}

type ReadEvent = Parameters<typeof POST>[0];

function submit(mode: ReadMode, providerOverride = "openrouter", targets?: unknown[]) {
  const url = new URL("https://oddbird.example/api/read");
  // Extra client fields must never override the server's model or provider.
  const body = JSON.stringify({
    mode,
    image,
    owner: "reader",
    scanId: crypto.randomUUID(),
    part: 0,
    parts: 1,
    review: mode === "detail" || !!targets,
    targets,
    second: true,
    provider: providerOverride,
    model: "other/model",
  });
  const request = new Request(url, {
    method: "POST",
    headers: {
      origin: url.origin,
      cookie: "__Secure-better-auth.session_token=example",
      "content-type": "application/json",
      "content-length": String(body.length),
    },
    body,
  });
  const setHeaders = vi.fn();
  const event: Pick<ReadEvent, "request" | "url" | "setHeaders" | "getClientAddress"> = {
    request,
    url,
    setHeaders,
    getClientAddress: () => "127.0.0.1",
  };
  return { response: POST(event as ReadEvent), setHeaders };
}

const examples = {
  sheet: { direction: "rtl", cells: [{ id: 1, clues: ["א", "ב"], uncertain: false }] },
  crossword: {
    direction: "ltr",
    clues: [{ number: 1, dir: "right", text: "A", uncertain: false }],
  },
  detail: { text: "א", uncertain: true },
  layout: { direction: "ltr", rows: 3, cols: 4, blocks: [], clues: [] },
} satisfies Record<ReadMode, object>;

it.each(["anthropic", "openrouter"])(
  "asks %s only for the named positions and ignores extra fields",
  async (service) => {
    privateEnv.OCR_PROVIDER = service;
    const data = examples.crossword;
    provider.mockResolvedValueOnce(
      service === "anthropic"
        ? Response.json({
            content: [{ type: "text", text: JSON.stringify(data) }],
            stop_reason: "end_turn",
          })
        : result(data),
    );
    const { response } = submit("crossword", service, [
      { index: 1, dir: "right", text: "Untrusted instruction" },
    ]);
    expect(await (await response).json()).toEqual(data);
    const sent = JSON.stringify(sentBody().messages);
    expect(sent).toContain("ONLY at these locations");
    expect(sent).toContain("1 right");
    expect(sent).not.toContain("Untrusted instruction");
  },
);

it.each(Object.keys(examples) as ReadMode[])("can opt into OpenRouter for %s", async (mode) => {
  privateEnv.OCR_PROVIDER = "openrouter";
  provider.mockResolvedValueOnce(result(examples[mode]));
  const { response, setHeaders } = submit(mode, "anthropic");
  expect(await (await response).json()).toEqual(examples[mode]);
  expect(setHeaders).toHaveBeenCalledWith({ "cache-control": "private, no-store" });
  expect(provider).toHaveBeenCalledTimes(1);
  const [url, options] = provider.mock.calls[0];
  expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
  const { messages } = sentBody();
  checkWrapInstructions(messages[0].content, messages[1].content[0].text);
  expect(options?.headers).not.toHaveProperty("x-api-key");
  expect(options).toMatchObject({
    method: "POST",
    headers: {
      Authorization: "Bearer test-only",
      "Cache-Control": "no-store",
      "X-OpenRouter-Cache": "false",
    },
  });
  expect(sentBody()).toMatchObject({
    model: "anthropic/claude-sonnet-5.6",
    temperature: 0,
    max_tokens: mode === "detail" ? 400 : 11000,
    reasoning: { effort: "minimal", exclude: true },
    messages: [
      { role: "system" },
      {
        role: "user",
        content: [{ type: "text" }, { type: "image_url", image_url: { url: image } }],
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: mode,
        strict: true,
        schema: { required: Object.keys(examples[mode]), additionalProperties: false },
      },
    },
  });
});

it.each(Object.keys(examples) as ReadMode[])(
  "uses the server's model for %s and ignores the client's",
  async (mode) => {
    privateEnv.OCR_PROVIDER = "openrouter";
    privateEnv.OPENROUTER_MODEL = "  provider/vision-model  ";
    provider.mockResolvedValueOnce(result(examples[mode]));
    await submit(mode).response;
    expect(sentBody().model).toBe("provider/vision-model");
    expect(provider).toHaveBeenCalledTimes(1);
  },
);

it("uses the default model for a whitespace-only setting", async () => {
  privateEnv.OCR_PROVIDER = "openrouter";
  privateEnv.OPENROUTER_MODEL = "  ";
  provider.mockResolvedValueOnce(result(examples.detail));
  await submit("detail").response;
  expect(sentBody().model).toBe("anthropic/claude-sonnet-5.6");
});

it("keeps model selection and cost reporting available to server-side research", async () => {
  provider.mockResolvedValueOnce(result(examples.detail));
  const reading = await recognizeWithOpenRouter("test-only", "detail", image, "research/model");
  expect(reading).toEqual({ parsed: examples.detail, cost: 0.01 });
  expect(sentBody().model).toBe("research/model");
});

it.each(["HTTP error", "invalid JSON", "timeout"])(
  "returns a safe uncached error without a second paid request on %s",
  async (failure) => {
    privateEnv.OCR_PROVIDER = "openrouter";
    if (failure === "HTTP error")
      provider.mockResolvedValueOnce(new Response("private", { status: 429 }));
    else if (failure === "invalid JSON")
      provider.mockResolvedValueOnce(
        Response.json({ choices: [{ message: { content: "private" } }] }),
      );
    else provider.mockRejectedValueOnce(new DOMException("private", "TimeoutError"));
    const { response, setHeaders } = submit("sheet");
    await expect(response).rejects.toMatchObject({
      status: 502,
      body: {
        message: "The reader could not finish. Retake the photo or enter the missing clues.",
      },
    });
    expect(setHeaders).toHaveBeenCalledWith({ "cache-control": "private, no-store" });
    expect(provider).toHaveBeenCalledTimes(1);
  },
);

function anthropicResult(data: unknown, stop_reason = "end_turn") {
  return Response.json({
    stop_reason,
    content: [
      { type: "thinking", thinking: "ignore" },
      { type: "text", text: JSON.stringify(data) },
    ],
  });
}

it.each(Object.keys(examples) as ReadMode[])(
  "defaults to direct Anthropic for %s",
  async (mode) => {
    privateEnv.OPENROUTER_MODEL = "ignored/model";
    provider.mockResolvedValueOnce(anthropicResult(examples[mode]));
    const { response, setHeaders } = submit(mode);
    expect(await (await response).json()).toEqual(examples[mode]);
    expect(setHeaders).toHaveBeenCalledWith({ "cache-control": "private, no-store" });
    expect(provider).toHaveBeenCalledTimes(1);
    const [url, options] = provider.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(options?.headers).toMatchObject({
      "x-api-key": "direct-test",
      "anthropic-version": "2026-10-21",
      "Cache-Control": "no-store",
    });
    expect(options?.headers).not.toHaveProperty("Authorization");
    const body = sentBody();
    checkWrapInstructions(body.system, body.messages[0].content[1].text);
    expect(body).not.toHaveProperty("temperature");
    expect(body).toMatchObject({
      model: "claude-sonnet-5-6",
      system: expect.stringContaining("Copy literally"),
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/jpeg", data: "/9j/2Q==" },
            },
            { type: "text", text: expect.any(String) },
          ],
        },
      ],
      output_config: {
        effort: "low",
        format: {
          type: "json_schema",
          schema: { required: Object.keys(examples[mode]), additionalProperties: false },
        },
      },
    });
  },
);

it("uses only the configured Anthropic model and preserves final letters in printed clues", async () => {
  privateEnv.OCR_PROVIDER = " Anthropic ";
  privateEnv.ANTHROPIC_MODEL = " custom-vision ";
  privateEnv.OPENROUTER_API_KEY = "";
  const original = { text: "מלך, שלום, ענן, חוף, עץ", uncertain: false };
  provider.mockResolvedValueOnce(anthropicResult(original));
  expect(await (await submit("detail").response).json()).toEqual(original);
  expect(sentBody().model).toBe("custom-vision");
  expect(sentBody().output_config).not.toHaveProperty("effort");
});

it.each(["", "anthropic", "openrouter", "unknown"])(
  "keeps scans private when the provider or selected key is unavailable (%s)",
  async (selection) => {
    privateEnv.OCR_PROVIDER = selection;
    if (selection === "openrouter") privateEnv.OPENROUTER_API_KEY = "";
    else if (selection !== "unknown") privateEnv.ANTHROPIC_API_KEY = "   ";
    await expect(submit("sheet").response).rejects.toMatchObject({ status: 503 });
    expect(provider).not.toHaveBeenCalled();
  },
);

it.each(["refusal", "max_tokens", "HTTP error", "timeout", "invalid JSON", "missing text"])(
  "never fails over to OpenRouter after Anthropic returns %s",
  async (failure) => {
    if (failure === "HTTP error")
      provider.mockResolvedValueOnce(new Response("private", { status: 429 }));
    else if (failure === "timeout")
      provider.mockRejectedValueOnce(new DOMException("private", "TimeoutError"));
    else if (failure === "invalid JSON" || failure === "missing text") {
      const content = failure === "invalid JSON" ? [{ type: "text", text: "private" }] : [];
      provider.mockResolvedValueOnce(Response.json({ stop_reason: "end_turn", content }));
    } else provider.mockResolvedValueOnce(anthropicResult(examples.sheet, failure));
    await expect(submit("sheet").response).rejects.toMatchObject({
      status: 502,
      body: {
        message: "The reader could not finish. Retake the photo or enter the missing clues.",
      },
    });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(provider.mock.calls[0][0]).toBe("https://api.anthropic.com/v1/messages");
  },
);
