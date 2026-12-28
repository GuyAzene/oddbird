<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { PUBLIC_CONVEX_URL } from "$app/env/public";
  import { ConvexHttpClient } from "convex/browser";
  import { api } from "../../convex/_generated/api";
  import { LoaderCircle, Mail } from "@lucide/svelte";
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
  }: {
    close: () => void;
    changePassword?: boolean;
    deleteAccount?: boolean;
    accountEmail?: string;
    initialError?: string;
    initialNotice?: string;
    signup?: boolean;
    initialName?: string;
    signedIn?: (id: string) => void;
  } = $props();
  type Step = "login" | "signup" | "forgot" | "link";
  const formId = $props.id();
  let step = $state<Step>(untrack(() => (signup ? "signup" : "login")));
  let email = $state("");
  let password = $state("");
  let current = $state("");
  let display = $state(untrack(() => displayName(initialName)));
  let confirmed = $state(false);
  let emailEnabled = $state(false);
  let busy = $state(false);
  let error = $state<string>();
  let done = $state(false);
  const mode = $derived(deleteAccount ? "delete" : changePassword ? "change" : step);
  const emailOnly = $derived(mode === "forgot" || mode === "link");
  const newPassword = $derived(mode === "signup" || mode === "change");
  const titles = {
    login: "Sign in",
    signup: "Create account",
    change: "Change password",
    forgot: "Forgot password?",
    link: "Sign in by email",
    delete: "Delete account",
  };
  const title = $derived(done && emailOnly ? "Check your inbox" : titles[mode]);

  onMount(() => {
    if ((mode !== "login" && mode !== "signup") || !PUBLIC_CONVEX_URL) return;
    // The password form works independently of email delivery.
    void new ConvexHttpClient(PUBLIC_CONVEX_URL)
      .query(api.account.emailEnabled, {})
      .then((enabled) => (emailEnabled = enabled))
      .catch(() => (emailEnabled = false));
  });

  function switchTo(next: Step) {
    step = next;
    error = "";
    password = "";
    done = false;
  }

  async function request() {
    const credentials = { email: email.trim(), password };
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
          redirectTo: "/reset-password",
        });
      case "link": {
        // Preserve a private puzzle invitation without forwarding arbitrary URLs or parameters.
        const path = location.pathname;
        return auth.signIn.magicLink({
          email: credentials.email,
          callbackURL: /^\/share\/[a-f0-9]{64}$/.test(path) ? path : "/",
          errorCallbackURL: "/?login=expired",
        });
      }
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
      if (mode === "delete") {
        if (!confirmed || !password) return;
        const expected = accountEmail;
        const session = await auth.getSession();
        if (!expected || session.data?.user.email !== expected) {
          error = "Your session changed. Sign in again before deleting this account.";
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
        close();
        if (result.data && "user" in result.data) signedIn?.(result.data.user.id);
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
        <p role="status">
          If <strong><bdi>{email.trim()}</bdi></strong> is registered, you’ll get an email with
          instructions to {mode === "forgot" ? "reset your password" : "sign in"}.
        </p>
        {#if mode === "link"}
          <p>
            If you haven’t verified this address yet, the link will ask you to set a password first.
          </p>
        {/if}
        <button class="btn" onclick={close}>Done</button>
        <button class="text" onclick={() => switchTo(step)}>Try another email</button>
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
        {#if mode === "forgot"}
          <p>Enter your account email to get a password reset link.</p>
        {:else if mode === "link"}
          <p>Enter the email you used to create your account. We’ll send you a one-time link.</p>
        {:else if initialError && error === undefined}
          <p class="error" role="alert">{initialError}</p>
        {:else if initialNotice && error === undefined}
          <p class="notice" role="status">{initialNotice}</p>
        {:else}
          <p class="intro">Find your rooms on any device and share blank copies of your scans.</p>
        {/if}
        {#if mode === "signup"}
          <DisplayName bind:value={display} focus={!display} disabled={busy} />
        {/if}
        <label
          >Email<input
            data-focus
            type="email"
            autocomplete="email"
            autocapitalize="none"
            required
            disabled={busy}
            bind:value={email}
          /></label
        >
      {/if}
      {#if !emailOnly}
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
            : mode === "link"
              ? "Send sign-in link"
              : title}</button
        >
        {#if mode === "delete"}
          <button class="text" disabled={busy} onclick={close}>Cancel</button>
        {:else if mode === "login"}
          <div class="alternatives">
            {#if emailEnabled}
              <button class="text" disabled={busy} onclick={() => switchTo("link")}
                ><Mail size={16} />Use a sign-in link</button
              >
            {/if}
            <button class="text" disabled={busy} onclick={() => switchTo("signup")}
              >Create account</button
            >
          </div>
        {:else if mode !== "change"}
          <button class="text" disabled={busy} onclick={() => switchTo("login")}>
            {mode === "signup" ? "Already registered? Sign in" : "Back to sign in"}
          </button>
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
  .alternatives {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-around;
    gap: 0 8px;
    font-size: 15px;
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
