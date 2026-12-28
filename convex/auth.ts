import { createClient, type AuthFunctions, type GenericCtx } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import { requireActionCtx } from "@convex-dev/better-auth/utils";
import { betterAuth } from "better-auth/minimal";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { magicLink } from "better-auth/plugins/magic-link";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { env } from "./_generated/server";
import authConfig from "./auth.config";
import { mailConfigured, sendAccountEmail } from "./mail";
import { authReturn } from "../src/lib/authReturn";
import { displayName, nameError } from "../src/lib/displayName";

const authFunctions: AuthFunctions = internal.auth;
export const authComponent = createClient<DataModel>(components.betterAuth, {
  authFunctions,
  triggers: {
    user: {
      onDelete: async (ctx, user) => {
        await ctx.scheduler.runAfter(0, internal.cleanup.removeAccount, { userId: user._id });
      },
    },
  },
});
export const { onDelete } = authComponent.triggersApi();

export function createAuth(ctx: GenericCtx<DataModel>, delivering = false) {
  if (!env.SITE_URL || !env.BETTER_AUTH_SECRET) {
    throw new Error(
      "Set SITE_URL and BETTER_AUTH_SECRET in Convex. For a new local checkout, leave this running and run vp run setup:local in a second terminal.",
    );
  }
  const local = env.SITE_URL.startsWith("http://127.0.0.1:");
  return betterAuth({
    appName: "Oddbird",
    baseURL: env.SITE_URL,
    trustedOrigins: local ? [env.SITE_URL, "http://localhost:5173"] : [env.SITE_URL],
    secret: env.BETTER_AUTH_SECRET,
    database: authComponent.adapter(ctx),
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // A login link may outlive the account that requested it. Without
            // a signup name it must never recreate a deleted account.
            const name = displayName(user.name);
            return name ? { data: { ...user, name } } : false;
          },
        },
      },
    },
    user: { deleteUser: { enabled: true } },
    verification: { storeIdentifier: "hashed" },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 1800,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token, url: callback }) => {
        const url = new URL("/reset-password", env.SITE_URL);
        const params = new URLSearchParams({ token });
        const returnTo = authReturn(new URL(callback).searchParams.get("callbackURL"));
        if (returnTo !== "/") params.set("returnTo", returnTo);
        url.hash = params.toString();
        await sendAccountEmail(user.email, url.href, "reset");
      },
      onPasswordReset: async ({ user }) => {
        if (!user.emailVerified)
          await requireActionCtx(ctx).runMutation(components.betterAuth.adapter.updateOne, {
            input: {
              model: "user",
              where: [{ field: "_id", value: user.id }],
              update: { emailVerified: true, updatedAt: Date.now() },
            },
          });
      },
    },
    hooks: {
      before: createAuthMiddleware(async (request) => {
        if (request.path === "/delete-user" && !request.body?.password)
          throw new APIError("BAD_REQUEST", { message: "Enter your current password." });
        const signIn = request.path === "/sign-in/magic-link";
        if (delivering || (!signIn && request.path !== "/request-password-reset")) return;
        if (!mailConfigured())
          throw new APIError("SERVICE_UNAVAILABLE", { message: "Account email is unavailable." });
        const email = request.body?.email;
        if (
          typeof email !== "string" ||
          email.length > 254 ||
          !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
        )
          throw new APIError("BAD_REQUEST", { message: "Enter a valid email address." });
        const supplied = signIn ? request.body?.name : undefined;
        const name = typeof supplied === "string" ? displayName(supplied) : "";
        if (supplied !== undefined && !name)
          throw new APIError("BAD_REQUEST", { message: nameError });
        const returnTo = authReturn(signIn ? request.body?.callbackURL : request.body?.redirectTo);
        await requireActionCtx(ctx).scheduler.runAfter(0, internal.account.deliver, {
          email: email.toLowerCase(),
          signIn,
          ...(name ? { name } : {}),
          returnTo,
        });
        return request.json({ status: true });
      }),
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/request-password-reset": { window: 60, max: 3 },
        "/sign-in/magic-link": { window: 60, max: 3 },
        "/delete-user": { window: 60, max: 5 },
      },
    },
    advanced: { ipAddress: { ipAddressHeaders: ["x-forwarded-for"] } },
    plugins: [
      magicLink({
        storeToken: "hashed",
        expiresIn: 600,
        sendMagicLink: ({ email, url, token, metadata }) => {
          if (metadata?.firstVerification) {
            // Redeeming this link retires the unverified password. Require a
            // deliberate click, so even a mail preview can't trigger that.
            const confirm = new URL("/", env.SITE_URL);
            confirm.searchParams.set("login", "verify");
            const returnTo = authReturn(new URL(url).searchParams.get("callbackURL"));
            confirm.hash = new URLSearchParams({ token, returnTo }).toString();
            return sendAccountEmail(email, confirm.href, "verify");
          }
          return sendAccountEmail(email, url, metadata?.signup ? "signup" : "login");
        },
      }),
      convex({ authConfig, jwt: { expirationSeconds: 90, definePayload: () => ({}) } }),
    ],
  });
}
