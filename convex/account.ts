import { v } from "convex/values";
import { env, internalAction, query } from "./_generated/server";
import { createAuth } from "./auth";
import { mailConfigured } from "./mail";
import { authNotice } from "../src/lib/authReturn";

export const emailEnabled = query({
  args: {},
  returns: v.boolean(),
  handler: () => mailConfigured(),
});

// Queue the request, never a bearer link. Token creation and delivery happen
// together in this job, and the caller can't time a lookup of an email address.
export const deliver = internalAction({
  args: {
    email: v.string(),
    signIn: v.boolean(),
    returnTo: v.string(),
    name: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { email, signIn, returnTo, name }) => {
    const auth = createAuth(ctx, true);
    const { internalAdapter } = await auth.$context;
    const found = await internalAdapter.findUserByEmail(email);
    // Only an explicit signup carries a name. Existing accounts always retain
    // their own name, even if someone chose signup instead of sign-in.
    if (!found && !(signIn && name)) return null;
    // Better Auth removes password credentials when a magic link claims an
    // unverified account. Prove mailbox ownership with a password reset first.
    if (signIn && (!found || found.user.emailVerified)) {
      await auth.api.signInMagicLink({
        headers: new Headers({ origin: env.SITE_URL }),
        body: {
          email,
          ...(!found ? { name, metadata: { signup: true } } : {}),
          callbackURL: returnTo,
          errorCallbackURL: authNotice("expired", returnTo),
        },
      });
    } else {
      await auth.api.requestPasswordReset({
        body: { email, redirectTo: returnTo },
      });
    }
    return null;
  },
});
