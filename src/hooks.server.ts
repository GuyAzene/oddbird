import { redirect } from "@sveltejs/kit";
import type { Handle } from "@sveltejs/kit/hooks";

export const handle: Handle = async ({ resolve, event }) => {
  const { url, request } = event;
  if (
    url.hostname === "oddbird.azene-guy.workers.dev" &&
    (request.method === "GET" || request.method === "HEAD")
  ) {
    const site = "https://oddbird.azene.co";
    redirect(308, site + url.pathname + url.search, { external: [site] });
  }
  return resolve(event);
};
