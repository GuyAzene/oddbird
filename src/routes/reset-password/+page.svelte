<script lang="ts">
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import { LoaderCircle } from "@lucide/svelte";
  import Brand from "../../lib/Brand.svelte";
  import { auth } from "../../lib/auth";
  import { authNotice, authReturn } from "../../lib/authReturn";

  let token = $state<string>();
  let returnTo = $state("/");
  let password = $state("");
  let confirm = $state("");
  let busy = $state(false);
  let error = $state("");

  function readToken() {
    // Keep the single-use token only in memory. Support both Oddbird's email
    // fragment and the query returned by Better Auth's reset callback.
    const url = new URL(location.href);
    password = confirm = error = "";
    const fragment = new URLSearchParams(url.hash.slice(1));
    returnTo = authReturn(fragment.get("returnTo") ?? url.searchParams.get("returnTo"));
    token = fragment.get("token") ?? url.searchParams.get("token") ?? "";
    // A shallow navigation would retain the original URL in history.state.
    if (url.hash || url.search) void goto("/reset-password", { replace: true, reset: false });
  }

  onMount(readToken);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !token) return;
    if (password !== confirm) {
      error = "The two passwords don’t match.";
      return;
    }
    busy = true;
    error = "";
    try {
      const result = await auth.resetPassword({ token, newPassword: password });
      if (!result.error) {
        location.replace(authNotice("reset", returnTo));
      } else if (result.error.code === "INVALID_TOKEN" || result.error.code === "USER_NOT_FOUND") {
        token = "";
        password = confirm = "";
      } else {
        error =
          result.error.status === 429
            ? "Please wait a minute before trying again."
            : "Couldn’t reset your password. Try again.";
      }
    } catch {
      error = "Couldn’t reach Oddbird. Check your connection and try again.";
    } finally {
      busy = false;
    }
  }
</script>

<svelte:window onhashchange={readToken} />

<svelte:head>
  <title>Reset password · Oddbird</title>
  <meta name="robots" content="noindex, nofollow" />
  <meta name="referrer" content="no-referrer" />
</svelte:head>

<main>
  <Brand />
  <div class="sheet stack">
    {#if token === undefined}
      <p role="status">Opening reset link…</p>
    {:else if token}
      <h1>Reset password</h1>
      <form class="stack" onsubmit={submit}>
        <label
          >New password <span>10 characters minimum</span>
          <input
            type="password"
            autocomplete="new-password"
            required
            minlength="10"
            maxlength="128"
            bind:value={password}
          />
        </label>
        <label
          >Confirm new password
          <input
            type="password"
            autocomplete="new-password"
            required
            minlength="10"
            maxlength="128"
            bind:value={confirm}
          />
        </label>
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        <button class="btn" disabled={busy}>
          {#if busy}<LoaderCircle class="spin" size={19} />{/if}Reset password
        </button>
      </form>
    {:else}
      <h1>Link unavailable</h1>
      <p role="alert">
        This link is invalid or has expired. Choose <strong>Forgot password?</strong> on the sign-in screen
        to get a new one.
      </p>
      <a class="text" href={authNotice("expired", returnTo)}>Back to sign in</a>
    {/if}
  </div>
</main>

<style>
  main {
    width: min(460px, 92%);
    margin: 0 auto;
    padding: 24px 0;
  }
  .sheet {
    margin-top: 24px;
    padding: clamp(18px, 5vw, 30px);
    box-shadow: 3px 4px var(--ink);
  }
  h1 {
    font-size: 34px;
  }
  span {
    display: inline-block;
    font-size: 14px;
    color: var(--muted);
    margin-inline-start: 5px;
    font-weight: 500;
  }
</style>
