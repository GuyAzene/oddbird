// Only these in-app destinations can survive an email round trip. Keep the
// check identical on the server issuing the link and the returning browser.
export function authReturn(input: unknown): string {
  if (
    typeof input === "string" &&
    (input === "/?scan=1" ||
      input === "/?join=1" ||
      /^\/share\/[a-f0-9]{64}$/.test(input) ||
      /^\/room\/[A-Z2-9]{6}$/.test(input))
  )
    return input;
  return "/";
}

export function authNotice(status: "expired" | "reset", destination: unknown) {
  const params = new URLSearchParams({ login: status });
  const path = authReturn(destination);
  if (path !== "/") params.set("returnTo", path);
  return "/?" + params.toString();
}

// Only called after the mailbox owner confirms. Rebuild the Better Auth
// endpoint instead of accepting a URL from the email fragment.
export function verifySignInPath(token: string, destination: unknown) {
  const callbackURL = authReturn(destination);
  const params = new URLSearchParams({
    token,
    callbackURL,
    errorCallbackURL: authNotice("expired", callbackURL),
  });
  return "/api/auth/magic-link/verify?" + params;
}
