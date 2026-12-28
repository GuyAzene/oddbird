import { expect, it } from "vite-plus/test";
import { handle } from "../src/hooks.server";

function visit(origin: string, method = "GET") {
  const url = new URL("/room/XYZ123?from=invite", origin);
  return handle({
    event: { url, request: new Request(url, { method }) },
    resolve: () => Promise.resolve(new Response("app")),
  } as unknown as Parameters<typeof handle>[0]);
}

it("preserves room paths and queries on links issued before the custom domain", async () => {
  for (const method of ["GET", "HEAD"]) {
    await expect(visit("https://oddbird.azene-guy.workers.dev", method)).rejects.toMatchObject({
      status: 308,
      location: "https://oddbird.azene.co/room/XYZ123?from=invite",
    });
  }
  for (const origin of ["https://oddbird.azene.co", "http://127.0.0.1:5173"]) {
    expect(await (await visit(origin)).text()).toBe("app");
  }
});
