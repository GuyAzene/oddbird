<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { PUBLIC_CONVEX_URL } from "$app/env/public";
  import { ConvexHttpClient } from "convex/browser";
  import { api } from "../../convex/_generated/api";
  import { KeyRound, LoaderCircle, Mail, MailCheck } from "@lucide/svelte";
  import { authNotice, authReturn } from "./authReturn";
  import { scanLimit } from "./scanQuota";
  import { auth } from "./auth";
  import { activateProfile } from "./profile";
  import { displayName, nameError } from "./displayName";
  import DisplayName from "./DisplayName.svelte";
  import Dialog from "./Dialog.svelte";

  let {
    close,
    changePassword = false,
    deleteAccount = false,
    accountEmail,
    initialError = "",
    initialNotice = "",
    signup = false,
    initialName = "",
    signedIn,
    returnTo,
  }: {
    close: () => void;
    changePassword?: boolean;
    deleteAccount?: boolean;
    accountEmail?: string;
    initialError?: string;
    initialNotice?: string;
    signup?: boolean;
    initialName?: string;
    returnTo?: string;
    signedIn?: (id: string) => void | Promise<void>;
  } = $props();
  type Step = "login" | "signup" | "forgot";
  const formId = $props.id();
  let step = $state<Step>(untrack(() => (signup ? "signup" : "login")));
  const destination = $derived(
    authReturn(returnTo ?? (typeof location === "undefined" ? "/" : location.pathname)),
  );
  const scanning = $derived(destination === "/?scan=1");
  let link = $state(false);
  let email = $state(untrack(() => accountEmail ?? ""));
  let password = $state("");
  let current = $state("");
  let display = $state(untrack(() => displayName(initialName)));
  let confirmed = $state(false);
  let emailEnabled = $state(false);
  let busy = $state(false);
  let error = $state<string>();
  let done = $state(false);
  const mode = $derived(
    step === "forgot" ? step : deleteAccount ? "delete" : changePassword ? "change" : step,
  );
  const signing = $derived(mode === "login" || mode === "signup");
  const emailOnly = $derived(mode === "forgot" || (signing && link));
  const newPassword = $derived(mode === "signup" || mode === "change");
  const titles = {
    login: "Sign in",
    signup: "Create account",
    change: "Change password",
    forgot: "Forgot password?",
    delete: "Delete account",
  };
  const title = $derived(
    done && emailOnly
      ? "Check your inbox"
      : signing && scanning
        ? mode === "signup"
          ? "Sign up to scan"
          : "Sign in to scan"
        : mode === "forgot" && accountEmail
          ? "Set a password"
          : titles[mode],
  );

  onMount(() => {
    if (!PUBLIC_CONVEX_URL) return;
    // The password form works independently of email delivery.
    void new ConvexHttpClient(PUBLIC_CONVEX_URL)
      .query(api.account.emailEnabled, {})
      .then((enabled) => (emailEnabled = enabled))
      .catch(() => (emailEnabled = false));
  });

  function switchTo(next: Step) {
    if (step === next && !done) return;
    step = next;
    current = "";
    confirmed = false;
    error = "";
    password = "";
    done = false;
  }

  async function request() {
    const credentials = { email: email.trim(), password };
    if (signing && link) {
      return auth.signIn.magicLink({
        email: credentials.email,
        ...(mode === "signup" ? { name: display.trim() } : {}),
        callbackURL: destination,
        errorCallbackURL: authNotice("expired", destination),
      });
    }
    switch (mode) {
      case "change":
        return auth.changePassword({
          currentPassword: current,
          newPassword: password,
          revokeOtherSessions: true,
        });
      case "delete":
        return auth.deleteUser({ password });
      case "forgot":
        return auth.requestPasswordReset({
          email: credentials.email,
          redirectTo: destination,
        });
      case "signup":
        return auth.signUp.email({ ...credentials, name: display.trim() });
      case "login":
        return auth.signIn.email(credentials);
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || (emailOnly && !emailEnabled)) return;
    if (mode === "signup" && !displayName(display)) {
      error = nameError;
      return;
    }
    busy = true;
    error = "";
    try {
      if (mode === "delete" || mode === "change") {
        if (mode === "delete" && (!confirmed || !password)) return;
        const expected = accountEmail;
        const session = await auth.getSession();
        if (!expected || session.data?.user.email !== expected) {
          error = "Your session changed. Sign in again before updating this account.";
          return;
        }
      }
      const result = await request();
      if (result.error) {
        error =
          result.error.status === 429
            ? "Please wait a minute before trying again."
            : emailOnly
              ? "Couldn’t send the email. Check the address and try again."
              : result.error.message || "Check your details and try again.";
      } else if (mode === "delete") {
        activateProfile();
        location.replace("/");
      } else if (mode === "change" || emailOnly) {
        done = true;
        current = password = "";
      } else {
        if (signedIn && result.data && "user" in result.data) await signedIn(result.data.user.id);
        else close();
      }
    } catch {
      error = "Couldn’t reach Oddbird. Check your connection and try again.";
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  {title}
  close={() => {
    if (!busy) close();
  }}
>
  {#if done}
    <div class="stack">
      {#if emailOnly}
        <div class="stamp"><MailCheck size={26} /></div>
        <p role="status">
          {#if mode === "signup"}
            Follow the link we sent to <strong><bdi>{email.trim()}</bdi></strong> to finish signing up.
          {:else}
            If <strong><bdi>{email.trim()}</bdi></strong> has an account, you’ll receive a link to
            {mode === "forgot" ? "set your password" : "sign in"}.
          {/if}
        </p>
        <p>
          {mode === "forgot" ? "Reset links last 30 minutes." : "Magic links last 10 minutes."}
          {#if scanning}After sign-in, you can choose your photo.{/if}
        </p>
        {#if mode !== "forgot"}
          <p class="hint">
            If your email needs verification, you’ll get a link to set a password first.
          </p>
        {/if}
        <button class="btn" onclick={close}>Done</button>
        <button class="text" onclick={() => switchTo(step)}>Didn’t get a link? Try again</button>
        {#if mode === "login"}
          <button class="text" onclick={() => switchTo("signup")}
            >New to Oddbird? Create an account</button
          >
        {/if}
      {:else}
        <p role="status">Password changed. Other devices have been signed out.</p>
        <button class="btn" onclick={close}>Done</button>
      {/if}
    </div>
  {:else}
    <form id={formId} class="stack" onsubmit={submit}>
      {#if mode === "change"}
        <label
          >Current password<input
            type="password"
            required
            disabled={busy}
            autocomplete="current-password"
            bind:value={current}
          /></label
        >
      {:else if mode === "delete"}
        <p>
          Deleting <strong><bdi>{accountEmail}</bdi></strong> closes your rooms for everyone and removes
          your puzzle links and history. Friends keep their own copies. Rooms you joined stay open.
        </p>
      {:else}
        {#if signing}
          <div class="tabs" role="group" aria-label="Account options">
            <button
              type="button"
              disabled={busy}
              aria-pressed={mode === "login"}
              onclick={() => switchTo("login")}>Sign in</button
            >
            <button
              type="button"
              disabled={busy}
              aria-pressed={mode === "signup"}
              onclick={() => switchTo("signup")}>Create account</button
            >
          </div>
        {/if}
        {#if mode === "forgot"}
          <p>
            We’ll email you a link to set a password.{#if scanning}
              You can pick your photo after signing in.{/if}
          </p>
        {:else if initialError && error === undefined}
          <p class="error" role="alert">{initialError}</p>
        {:else if initialNotice && error === undefined}
          <p class="notice" role="status">{initialNotice}</p>
        {:else}
          <p class="intro">
            {#if scanning}{scanLimit} scans a month. Pick your photo next.
            {:else if destination.startsWith("/share/")}Save a blank copy of this puzzle to play in
              your own room.
            {:else if destination.startsWith("/room/")}Return to this room on any device.
            {:else}Find your rooms on any device and share blank copies of your scans.{/if}
          </p>
        {/if}
        {#if mode === "signup"}
          <DisplayName bind:value={display} focus={!display} disabled={busy} />
        {/if}
        <label
          >Email<input
            data-focus
            type="email"
            autocomplete="email"
            readonly={mode === "forgot" && !!accountEmail}
            autocapitalize="none"
            required
            disabled={busy}
            bind:value={email}
          /></label
        >
      {/if}
      {#if emailOnly && signing}
        <p class="hint">
          {mode === "signup"
            ? "We’ll email you a one-time link to create your account."
            : "We’ll send a one-time link to your account email."}
        </p>
      {:else if !emailOnly}
        <div>
          <div class="spread">
            <label for={formId + "-password"}>
              {newPassword ? "New password" : mode === "delete" ? "Current password" : "Password"}
              {#if newPassword}<span>10 characters minimum</span>{/if}
            </label>
            {#if mode === "login" && emailEnabled}
              <button
                type="button"
                class="text forgot"
                disabled={busy}
                onclick={() => switchTo("forgot")}
              >
                Forgot password?
              </button>
            {/if}
          </div>
          <input
            id={formId + "-password"}
            type="password"
            autocomplete={newPassword ? "new-password" : "current-password"}
            required
            disabled={busy}
            minlength={newPassword ? 10 : 1}
            maxlength="128"
            bind:value={password}
          />
        </div>
      {/if}
      {#if mode === "delete"}
        <label class="confirm">
          <input type="checkbox" required bind:checked={confirmed} />I understand this can’t be
          undone.
        </label>
      {/if}
      {#if error}
        <p class="error" role="alert" {@attach (node) => node.scrollIntoView({ block: "nearest" })}>
          {error}
        </p>
      {/if}
    </form>
  {/if}
  {#snippet actions()}
    {#if !done}
      <div class="buttons">
        <button
          class={["btn", { danger: mode === "delete" }]}
          form={formId}
          disabled={busy ||
            (mode === "delete" && !confirmed) ||
            (mode === "signup" && !displayName(display))}
          >{#if busy}<LoaderCircle class="spin" size={19} />{/if}{mode === "forgot"
            ? "Send reset link"
            : signing && link
              ? mode === "signup"
                ? "Send sign-up link"
                : "Send sign-in link"
              : scanning && mode === "login"
                ? "Sign in & continue"
                : titles[mode]}</button
        >
        {#if signing && emailEnabled}
          <button
            class="text"
            disabled={busy}
            onclick={() => {
              link = !link;
              error = "";
            }}
          >
            {#if link}<KeyRound size={17} />Use a password{:else}<Mail size={17} />Use a magic link{/if}
          </button>
        {:else if mode === "forgot"}
          <button class="text" disabled={busy} onclick={() => switchTo("login")}>
            {accountEmail ? "Back" : "Back to sign in"}
          </button>
        {:else if !signing && emailEnabled}
          <button class="text" disabled={busy} onclick={() => switchTo("forgot")}
            >Set a password by email</button
          >
        {/if}
        {#if mode === "delete"}
          <button class="text" disabled={busy} onclick={close}>Cancel</button>
        {/if}
      </div>
    {/if}
  {/snippet}
</Dialog>

<style>
  .buttons {
    display: grid;
    gap: 10px;
  }
  .tabs {
    display: grid;
    grid-template-columns: 1fr 1.2fr;
    background: var(--wash);
    padding: 4px;
    border-radius: 14px;
  }
  .tabs button {
    min-height: 40px;
    font-weight: 750;
    font-size: 16px;
    color: var(--muted);
    border: 1.5px solid transparent;
    border-radius: 10px;
  }
  .tabs button[aria-pressed="true"] {
    background: var(--white);
    color: var(--ink);
    border-color: var(--ink);
    box-shadow: 0 2px var(--ink);
  }
  .hint {
    font-size: 15px;
    color: var(--muted);
  }
  .stamp {
    width: 50px;
    height: 50px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--mint);
    border: 2px solid var(--ink);
    transform: rotate(-8deg);
  }
  .forgot {
    min-height: 30px;
    font-size: 15px;
  }
  strong {
    overflow-wrap: anywhere;
    color: var(--ink);
  }
  .confirm {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
  }
  .confirm input {
    width: 20px;
    height: 20px;
    flex: none;
    margin: 0;
    min-height: 0;
    accent-color: var(--error);
  }
  .btn.danger {
    background: var(--error);
  }
  .notice {
    background: var(--clue);
    color: var(--ink);
    border-radius: 9px;
    padding: 10px 12px;
  }
  span {
    display: inline-block;
    font-size: 14px;
    color: var(--muted);
    margin-inline-start: 5px;
    font-weight: 500;
  }
  :global(dialog[data-compact]) .intro {
    display: none;
  }
  :global(dialog[data-compact]) .stack {
    gap: 6px;
  }
  :global(dialog[data-compact]) input {
    margin-top: 2px;
  }
  :global(dialog[data-compact]) .btn {
    min-height: 44px;
  }
  :global(dialog[data-compact]) .buttons {
    gap: 2px;
  }
</style>
