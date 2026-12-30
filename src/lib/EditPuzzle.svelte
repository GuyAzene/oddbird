<script lang="ts">
  import { PUBLIC_CONVEX_URL } from "$app/env/public";
  import { Image, LoaderCircle, Search, Undo2 } from "@lucide/svelte";
  import { onMount } from "svelte";
  import { api } from "../../convex/_generated/api";
  import { accountClient, failure } from "./auth";
  import { displayClue, normalizeBlanks } from "./blanks";
  import Dialog from "./Dialog.svelte";
  import { pictureAt, pictureKey, symbols } from "./puzzle";
  import { openEditor, type EditorSource } from "./realtime";

  let {
    code,
    accountId,
    current,
    initialClue = -1,
    close,
  }: {
    code: string;
    accountId: string;
    current?: EditorSource;
    initialClue?: number;
    close: (saved: boolean) => void;
  } = $props();

  // Keep a snapshot for conflict detection. Live updates in the room must
  // never replace an edit in progress or change its original comparison text.
  let original = $state.raw<EditorSource>();
  let title = $state("");
  let search = $state("");
  let edits = $state<Record<number, string>>({});
  let saving = $state(false);
  let problem = $state("");
  let discard = $state(false);
  let print = $state(-1);
  let zoom = $state(1);
  const lifetime = new AbortController();

  async function load() {
    problem = "";
    try {
      const source = current ?? (await openEditor(PUBLIC_CONVEX_URL, code, lifetime.signal));
      original = source;
      title = source.puzzle.title;
    } catch (error) {
      problem = failure(error, "Couldn’t load this puzzle. Check your connection and try again.");
    }
  }
  onMount(() => {
    void load();
    return () => lifetime.abort();
  });

  const puzzle = $derived(original?.puzzle);
  const photoKeys = $derived(new Set(original?.photoKeys));
  const rows = $derived(
    puzzle?.clues.map((clue, index) => {
      const picture = pictureAt(puzzle, clue.cell);
      const cell = picture ? pictureKey(picture) : String(clue.cell);
      const photo = photoKeys.has(cell) ? cell : photoKeys.has("page") ? "page" : undefined;
      const number = String(clue.number ?? index + 1);
      return {
        index,
        photo,
        number,
        label: symbols[clue.dir] + " " + number,
        text: displayClue(clue.text),
      };
    }) ?? [],
  );
  const photoKey = $derived(rows[print]?.photo);
  const visible = $derived.by(() => {
    const term = search.trim().toLowerCase();
    // Search original readings, so typing a correction never hides the focused field.
    if (term)
      return rows.filter((row) => row.number === term || row.text.toLowerCase().includes(term));
    if (!rows[initialClue]) return rows;
    return [rows[initialClue], ...rows.filter(({ index }) => index !== initialClue)];
  });
  const rename = $derived(
    puzzle && title.trim() !== puzzle.title
      ? { before: puzzle.title, after: title.trim() }
      : undefined,
  );
  const changes = $derived(
    puzzle
      ? Object.keys(edits)
          .map((id) => {
            const index = Number(id);
            return {
              index,
              before: puzzle.clues[index].text,
              after: normalizeBlanks(edits[index].trim()),
            };
          })
          .filter(({ before, after }) => before !== after)
      : [],
  );
  const dirty = $derived(!!rename || !!changes.length);
  const invalid = $derived(changes.find(({ after }) => !after || after.length > 500));

  function requestClose() {
    if (saving) return;
    if (dirty) discard = true;
    else close(false);
  }

  async function save() {
    if (!original || saving || !dirty || !title.trim() || invalid) return;
    saving = true;
    problem = "";
    try {
      const client = await accountClient(
        accountId,
        AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)]),
      );
      await client.mutation(api.library.edit, {
        code,
        roomId: original.roomId,
        title: rename,
        clues: changes,
      });
      close(true);
    } catch (error) {
      problem = failure(error, "Couldn’t save your changes. Check your connection and try again.");
    } finally {
      saving = false;
    }
  }
</script>

<Dialog title="Edit puzzle" close={requestClose}>
  {#if puzzle}
    <div class="stack">
      <p>Changes appear in every copy. Everyone keeps their answers.</p>
      <label
        >Puzzle name
        <input dir="auto" maxlength="120" bind:value={title} disabled={saving} required />
      </label>
      {#if rows.length}
        <div class="search">
          <Search size={18} />
          <input
            type="search"
            aria-label="Find a clue"
            placeholder="Find a clue by text or number"
            dir="auto"
            bind:value={search}
          />
        </div>
        <div class="fields">
          {#each visible as row (row.index)}
            <div class={["field", { edited: row.index in edits }]}>
              <div class="spread">
                <strong
                  >{row.label}{#if row.index === initialClue}
                    · Current clue{/if}</strong
                >
                <div class="line">
                  {#if row.index in edits}
                    <button
                      class="icon"
                      disabled={saving}
                      aria-label={"Undo change to " + row.label}
                      onclick={() => delete edits[row.index]}
                    >
                      <Undo2 size={17} />
                    </button>
                  {/if}
                  {#if row.photo}
                    <button
                      class="subtle"
                      aria-label={"View print for " + row.label}
                      onclick={() => {
                        zoom = 1;
                        print = row.index;
                      }}
                    >
                      <Image size={16} />Print
                    </button>
                  {/if}
                </div>
              </div>
              <textarea
                rows="2"
                maxlength="500"
                dir="auto"
                aria-label={"Clue " + row.label}
                required
                disabled={saving}
                value={edits[row.index] ?? row.text}
                oninput={(event) => {
                  const value = event.currentTarget.value;
                  if (value === row.text) delete edits[row.index];
                  else edits[row.index] = value;
                }}></textarea>
            </div>
          {:else}
            <p>No matching clues.</p>
          {/each}
        </div>
      {/if}
    </div>
  {:else if problem}
    <div class="stack">
      <p class="error" role="alert">{problem}</p>
      <button class="btn" onclick={load}>Try again</button>
    </div>
  {:else}
    <p class="line" role="status"><LoaderCircle class="spin" size={18} /> Loading puzzle…</p>
  {/if}
  {#snippet actions()}
    {#if puzzle}
      {#if !title.trim()}<p class="error" role="alert">Enter a puzzle name.</p>
      {:else if invalid}<p class="error" role="alert">
          Clue {rows[invalid.index].label} needs 1 to 500 characters.
        </p>
      {:else if problem}<p class="error" role="alert">{problem}</p>{/if}
      <div class="line save">
        <button class="subtle" disabled={saving} onclick={requestClose}>Cancel</button>
        <button
          class="btn"
          disabled={!dirty || !title.trim() || !!invalid || saving}
          onclick={save}
        >
          {#if saving}<LoaderCircle class="spin" size={18} />Saving…{:else}Save changes{/if}
        </button>
      </div>
    {/if}
  {/snippet}
</Dialog>

{#if discard}
  <Dialog title="Discard changes?" close={() => (discard = false)}>
    <div class="stack">
      <p>Your changes haven’t been saved yet.</p>
      <button class="btn" onclick={() => (discard = false)}>Keep editing</button>
      <button class="text" onclick={() => close(false)}>Discard changes</button>
    </div>
  </Dialog>
{/if}
{#if print >= 0 && original && photoKey}
  <Dialog title="Original print" wide={photoKey === "page"} close={() => (print = -1)}>
    <div class="stack">
      {#await original.loadPhotos([photoKey])}
        <p class="line" role="status"><LoaderCircle class="spin" size={18} />Loading print…</p>
      {:then photos}
        <div class="photo">
          <img src={photos[photoKey]} style:width={zoom * 100 + "%"} alt="Original print" />
        </div>
        <label class="line"
          >Zoom<input type="range" min="1" max="4" step=".25" bind:value={zoom} /></label
        >
      {:catch}
        <p class="error" role="alert">Couldn’t load the print. Close this preview and try again.</p>
      {/await}
      <strong dir="auto">{edits[print] ?? rows[print].text}</strong>
    </div>
  </Dialog>
{/if}

<style>
  p {
    font-size: 15px;
  }
  .search {
    position: sticky;
    top: -5px;
    z-index: 1;
    background: var(--paper);
    padding: 5px 0;
    margin-block: -5px;
  }
  .search :global(svg) {
    position: absolute;
    left: 12px;
    top: 18px;
    color: var(--muted);
  }
  .search input {
    padding-left: 40px;
    font-size: 16px;
  }
  .field {
    border-top: 1px solid var(--line);
    padding-block: 4px 12px;
    scroll-margin-top: 55px;
  }
  .field .spread {
    min-height: 42px;
  }
  .field .line {
    gap: 2px;
  }
  .field .subtle {
    color: var(--action);
    gap: 5px;
    padding-inline: 6px;
  }
  textarea {
    field-sizing: content;
    min-height: 66px;
    max-height: min(160px, 32dvh);
    resize: vertical;
    font-size: 18px;
    display: block;
    scroll-margin-top: 60px;
  }
  .edited textarea {
    background: var(--clue);
  }
  .save {
    padding: 3px 0;
  }
  .save .btn {
    flex: 1;
  }
  .photo {
    max-height: 48dvh;
    overflow: auto;
  }
  .photo img {
    display: block;
  }
  strong {
    overflow-wrap: anywhere;
  }
  @media (max-height: 570px) {
    .search {
      position: relative;
      top: 0;
    }
  }
</style>
