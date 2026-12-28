import { env } from "./_generated/server";

export function mailConfigured() {
  return Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim());
}

// Keep the sender fixed and never include provider responses, addresses or
// one-time links in logs. Only Better Auth callbacks call this function.
export async function sendAccountEmail(
  email: string,
  link: string,
  kind: "signup" | "login" | "verify" | "reset",
) {
  if (!mailConfigured() || new URL(link).origin !== new URL(env.SITE_URL).origin)
    throw new Error("Account email is unavailable.");
  const { subject, detail, action } = {
    signup: {
      subject: "Create your Oddbird account",
      detail: "Use this link within 10 minutes to confirm your email and create your account.",
      action: "Create account",
    },
    login: {
      subject: "Sign in to Oddbird",
      detail: "Use this link within 10 minutes to sign in.",
      action: "Sign in",
    },
    verify: {
      subject: "Sign in to Oddbird",
      detail:
        "Your email hasn’t been verified yet. Confirming sign-in will remove your old password and sign you out on other devices. Your puzzles stay saved. Open this link within 10 minutes to review your options.",
      action: "Continue to Oddbird",
    },
    reset: {
      subject: "Set your Oddbird password",
      detail:
        "Choose a password within 30 minutes. This also confirms your email for future sign-in links and signs out your other devices.",
      action: "Set password",
    },
  }[kind];
  const footer = "If you didn't request this email, you can ignore it.";
  const safeLink = link.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY?.trim()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM?.trim(),
      to: [email],
      subject,
      text: [subject, detail, link, footer].join("\n\n"),
      html: `<div style="max-width:440px;padding:24px;color:#281b35;background:#fff7ea;font:16px/1.5 sans-serif">
        <h2>${subject}</h2><p>${detail}</p>
        <a style="display:inline-block;background:#63267a;color:white;padding:12px 18px;border-radius:10px;font-weight:bold;text-decoration:none" href="${safeLink}">${action}</a>
        <p style="font-size:14px;color:#65566a">${footer}</p></div>`,
    }),
  });
  if (!response.ok) throw new Error(`Account email delivery failed (${response.status}).`);
}
