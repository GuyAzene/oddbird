<script lang="ts">
  import type { FunctionReturnType } from "convex/server";
  import { Share2, Trash2, ChevronRight, Pencil } from "@lucide/svelte";
  import { api } from "../../convex/_generated/api";
  import { accountClient, failure } from "./auth";
  import Dialog from "./Dialog.svelte";
  import EditPuzzle from "./EditPuzzle.svelte";
  import PuzzleShare from "./PuzzleShare.svelte";

  type Item = FunctionReturnType<typeof api.library.list>[number];
  let {
    accountId,
    items,
    changed,
  }: {
    accountId: string;
    items: Item[];
    changed: () => void;
  } = $props();
  let sharing = $state("");
  let editing = $state("");
  let removing = $state.raw<Item>();
  let busy = $state(false);
  let problem = $state("");

  async function remove(item: Item) {
    busy = true;
    problem = "";
    try {
      const client = await accountClient(accountId);
      await client.mutation(api.library.remove, { code: item.code });
      changed();
      removing = undefined;
    } catch (e) {
      problem = failure(e, "Couldn’t remove this copy. Please try again.");
    } finally {
      busy = false;
    }
  }
</script>

{#if items.length}
  <section>
    <h2>My puzzles</h2>
    <p>Copies stay saved for 14 days after the last edit on any copy.</p>
    {#each items as item (item.code)}
      <div class="line row">
        <a class="line" href={"/room/" + item.code}>
          <span>
            <bdi>{item.title}</bdi>
            <small
              >{item.progress}% filled · {item.canShare ? "Your scan" : "Shared with you"}</small
            >
          </span>
          <ChevronRight size={18} />
        </a>
        {#if item.canShare}
          <button
            class="icon"
            aria-label={"Edit puzzle " + item.title}
            title="Edit puzzle"
            onclick={() => (editing = item.code)}><Pencil size={18} /></button
          >
          <button
            class="icon"
            aria-label={"Share puzzle " + item.title}
            title="Share a blank copy"
            onclick={() => (sharing = item.code)}><Share2 size={19} /></button
          >
        {/if}
        <button
          class="icon"
          aria-label={"Remove puzzle " + item.title}
          title="Remove from library"
          onclick={() => {
            problem = "";
            removing = item;
          }}><Trash2 size={18} /></button
        >
      </div>
    {/each}
  </section>
{/if}

{#if editing}
  <EditPuzzle
    code={editing}
    {accountId}
    close={(saved) => {
      editing = "";
      if (saved) changed();
    }}
  />
{:else if sharing}
  <PuzzleShare code={sharing} {accountId} close={() => (sharing = "")} />
{:else if removing}
  <Dialog
    title="Remove your copy?"
    close={() => {
      if (!busy) removing = undefined;
    }}
  >
    <div class="stack">
      <p>
        This closes the room for <bdi>{removing.title}</bdi> and deletes its letters for everyone in that
        room.
      </p>
      {#if removing.canShare}<p>
          Your puzzle link will stop working. Friends who already saved a copy can keep playing.
        </p>{/if}
      {#if problem}<p class="error" role="alert">{problem}</p>{/if}
      <button class="btn" disabled={busy} onclick={() => removing && remove(removing)}
        >Remove from library</button
      >
      <button class="text" disabled={busy} onclick={() => (removing = undefined)}>Cancel</button>
    </div>
  </Dialog>
{/if}

<style>
  section {
    margin: 32px auto 0;
    max-width: 924px;
  }
  section p {
    margin: 8px 0 14px;
    font-size: 15px;
  }
  .row {
    border-top: 1px solid var(--line);
    gap: 4px;
  }
  a {
    flex: 1;
    min-width: 0;
    text-decoration: none;
    padding: 14px 0;
  }
  a span {
    display: grid;
    flex: 1;
    gap: 4px;
    min-width: 0;
  }
  a:hover bdi {
    text-decoration: underline;
  }
  bdi {
    font-weight: 780;
    font-size: 19px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  small {
    font-size: 14px;
    color: var(--muted);
  }
  button[title="Share a blank copy"] {
    background: var(--mint);
    border: 1.5px solid var(--ink);
  }
</style>
