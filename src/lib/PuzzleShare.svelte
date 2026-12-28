<script lang="ts">
  import { onMount } from "svelte";
  import { Copy, Check, Share2 } from "@lucide/svelte";
  import { api } from "../../convex/_generated/api";
  import { accountClient, failure } from "./auth";
  import Dialog from "./Dialog.svelte";

  let { code, accountId, close }: { code: string; accountId: string; close: () => void } = $props();
  let link = $state("");
  let copied = $state(false);
  let error = $state("");
  onMount(() => {
    void accountClient(accountId)
      .then((client) => client.mutation(api.library.share, { code }))
      .then((token) => {
        link = location.origin + "/share/" + token;
      })
      .catch((e) => {
        error = failure(e, "Couldn’t make a link. Sign in again and retry.");
      });
  });
  async function send(native: boolean) {
    try {
      error = "";
      if (native) await navigator.share({ title: "An Oddbird puzzle", url: link });
      else {
        await navigator.clipboard.writeText(link);
        copied = true;
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        error = "Select the link above and copy it manually.";
    }
  }
</script>

<Dialog title="Share a blank puzzle" {close}>
  <div class="stack">
    <p>
      Anyone with this link can sign in and get their own grid and the original print. Your letters
      and room stay private.
    </p>
    {#if link}
      <label
        >Puzzle link<input readonly value={link} onfocus={(e) => e.currentTarget.select()} /></label
      >
      <button class="btn" onclick={() => send(false)}>
        {#if copied}<Check size={19} />Link copied{:else}<Copy size={19} />Copy puzzle link{/if}
      </button>
      {#if typeof navigator.share === "function"}
        <button class="btn secondary" onclick={() => send(true)}
          ><Share2 size={19} />Share puzzle</button
        >
      {/if}
      <p>Removing your copy closes this link. Friends keep copies they’ve already opened.</p>
    {:else if !error}
      <p role="status">Making a link…</p>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
</Dialog>
