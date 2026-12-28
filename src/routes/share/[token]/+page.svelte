<script lang="ts">
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import { PUBLIC_CONVEX_URL } from "$app/env/public";
  import { ConvexHttpClient } from "convex/browser";
  import { ArrowRight, LoaderCircle } from "@lucide/svelte";
  import type { FunctionReturnType } from "convex/server";
  import { api } from "../../../../convex/_generated/api";
  import { auth, accountClient, failure } from "../../../lib/auth";
  import Account from "../../../lib/Account.svelte";
  import Brand from "../../../lib/Brand.svelte";
  import Cover from "../../../lib/Cover.svelte";

  const session = auth.useSession();
  const account = $derived($session.data?.user);
  const token = $derived(page.params.token!);
  let login = $state(false);
  let busy = $state(false);
  let error = $state("");
  let preview = $state.raw<FunctionReturnType<typeof api.library.preview>>();
  $effect(() => {
    const client = new ConvexHttpClient(PUBLIC_CONVEX_URL);
    let current = true;
    preview = undefined;
    error = "";
    void client
      .query(api.library.preview, { token })
      .then((data) => {
        if (current) preview = data && data.expiresAt > Date.now() ? data : null;
      })
      .catch(() => {
        if (current) error = "Couldn’t load this puzzle. Check your connection and reload.";
      });
    return () => {
      current = false;
    };
  });
  async function open() {
    if (!account || busy) return;
    busy = true;
    error = "";
    try {
      const client = await accountClient(account.id);
      const code = await client.mutation(api.library.accept, { token });
      await goto("/room/" + code);
    } catch (e) {
      error = failure(e, "Couldn’t open the puzzle. Sign in again and retry.");
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head
  ><title>A puzzle for you · Oddbird</title>
  <meta name="robots" content="noindex, nofollow" />
  <meta name="referrer" content="no-referrer" />
</svelte:head>
<main>
  <Brand />
  <div class="stack sheet">
    <div class="art"><Cover index={2} /></div>
    {#if preview}
      <span class="kicker">{preview.rows} × {preview.cols} · {preview.kind}</span>
      <h1 dir="auto">{preview.title}</h1>
      <p>
        A friend shared a puzzle. You’ll start with a blank grid in your own room. If you’ve opened
        it before, you’ll pick up where you left off.
      </p>
      {#if account}
        <button class="btn" disabled={busy} onclick={open}
          >Open my copy {#if busy}<LoaderCircle class="spin" size={19} />{:else}<ArrowRight
              size={19}
            />{/if}</button
        >
      {:else}
        <button class="btn" disabled={$session.isPending} onclick={() => (login = true)}
          >Sign in to save a copy</button
        >
      {/if}
    {:else if preview === null}
      <h1>Link unavailable</h1>
      <p>The puzzle expired or the sender removed it. Check My puzzles if you saved a copy.</p>
      <a class="text" href="/">Back to Oddbird</a>
    {:else if !error}<p role="status">Looking up this puzzle…</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
</main>
{#if login}<Account close={() => (login = false)} />{/if}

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
  .art {
    background: var(--mint);
    border-radius: 12px;
    padding: 10px 16%;
  }
  h1 {
    font-size: 36px;
    overflow-wrap: anywhere;
  }
</style>
