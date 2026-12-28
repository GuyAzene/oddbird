<script lang="ts">
  import { untrack, onDestroy } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import {
    ArrowLeftRight,
    Pencil,
    ArrowLeft,
    ArrowRight,
    Camera,
    Check,
    ChevronLeft,
    ChevronRight,
    Image,
    LoaderCircle,
    RefreshCw,
    Settings2,
    ZoomIn,
    ZoomOut,
    Grid2X2,
    ScanText,
  } from "@lucide/svelte";
  import {
    crossword,
    directions,
    step,
    symbols,
    type Puzzle,
    type Clue,
    type Direction,
  } from "./puzzle";
  import { detail, rereadClues, type Draft } from "./reader";
  import { inspect, roomPuzzle } from "./proof";
  import { displayClue, normalizeBlanks, spokenClue } from "./blanks";
  import Cover from "./Cover.svelte";
  import ClueText from "./ClueText.svelte";
  import { contextCrop, sourcesFor } from "./sources";
  import Dialog from "./Dialog.svelte";
  import DisplayName from "./DisplayName.svelte";
  import SignupPrompt from "./SignupPrompt.svelte";
  import { displayName } from "./displayName";

  let {
    draft,
    user,
    onCancel,
    onUpload,
    onStart,
    onSignup,
  }: {
    draft: Draft;
    user: string;
    onCancel: () => void;
    onUpload: () => void;
    onStart: (p: Puzzle, player: string) => Promise<void>;
    onSignup?: (player: string) => void;
  } = $props();
  const initial = untrack(() => draft);
  const base = structuredClone(initial.puzzle);
  let player = $derived(user);
  let nameField: DisplayName;
  // Keep conflicting readings available without another model request.
  const alternates = new SvelteMap<Clue, string>();
  let p = $state.raw(base);
  let id = $state(base.clues.length ? 0 : -1);
  let cell = $state(base.clues[0]?.cell ?? base.clues[0]?.start ?? 0);
  let editing = $state(false);
  let creating = $state(false);
  let creationError = $state("");
  let lastChoice = $state.raw<{ index: number; previous: Clue; proposal: string } | null>(null);
  let filtered = $state(true);
  let pane = $state<"grid" | "clues">(initial.needsGrid || !base.clues.length ? "grid" : "clues");
  let discard = $state(false);
  let enlarged = $state(false);
  let full = $state(""),
    settings = $state(!!initial.needsGrid);
  let compare = $state(
    !!initial.image &&
      initial.puzzle.clues.some((c) => c.text) &&
      (!initial.scan || base.kind === "crossword"),
  );
  let photoZoom = $state(1);
  let rows = $state(base.rows),
    cols = $state(base.cols),
    kind = $state(base.kind),
    direction = $state(base.direction);
  let busy = $state(false),
    message = $state(""),
    closeup = $state("");
  let input = $state<HTMLInputElement>();
  let sourceOverride = $state<Record<number, string>>({});
  const proof = $derived(inspect(p));
  const all = $derived(p.clues.map((_, i) => i));
  const suggested = $derived(all.filter((i) => proof.suggestions[i]));
  const issues = $derived(proof.count ? all.filter((i) => proof.pending[i]) : suggested);
  let originalLayout = $state(true);
  let retrying = $state(false);
  let scanNotice = $state(initial.notice);
  let retryMessage = $state("");
  const retryController = new AbortController();
  onDestroy(() => retryController.abort());
  const retryIds = $derived(
    originalLayout && draft.original && draft.scan && p.kind === "arrowword"
      ? issues.filter((i) => !p.clues[i].text.trim() || p.clues[i].uncertain)
      : [],
  );
  const visible = $derived(filtered && issues.length ? issues : all);
  const entry = $derived(proof.grid.entries[cell]);
  const clue = $derived(p.clues[id]);
  const ids = $derived(p.kind === "arrowword" ? entry.clues : entry.words);
  const path = $derived(proof.grid.words[id] ?? []);
  function pictures(current: Puzzle) {
    if (!initial.original) return {};
    return sourcesFor(initial.original, initial.scan, current) ?? {};
  }
  let sources = $state.raw<Record<string, string>>(base.sources ?? pictures(base));
  function clearPhotos() {
    Object.values(sourceOverride).forEach((url) => URL.revokeObjectURL(url));
    sourceOverride = {};
  }
  onDestroy(clearPhotos);
  const clueCell = $derived(clue?.cell);
  const tile = $derived(
    editing &&
      clueCell != null &&
      draft.original &&
      draft.scan &&
      p.rows === draft.scan.rows &&
      p.cols === draft.scan.cols
      ? contextCrop(draft.original, draft.scan, clueCell)
      : "",
  );
  const alt = $derived(clue ? alternates.get(clue) : "");
  function edit(i: number) {
    if (i < 0 || busy) return;
    pick(i);
    editing = true;
  }
  function pick(i: number) {
    if (busy || !p.clues.length) return;
    id = (i + p.clues.length) % p.clues.length;
    cell = p.clues[id].cell ?? p.clues[id].start;
    message = "";
    closeup = sourceOverride[id] ?? "";
  }
  function select(i: number) {
    if (busy) return;
    cell = i;
    const e = proof.grid.entries[i];
    const options = p.kind === "arrowword" ? e.clues : e.words;
    id = options[(options.indexOf(id) + 1) % options.length] ?? -1;
    closeup = sourceOverride[id] ?? "";
    message = "";
  }
  function change(patch: Partial<Clue>, i = id) {
    retryMessage = "";
    lastChoice = null;
    const before = p.clues[i];
    const next = { ...before, uncertain: false, ...patch };
    alternates.set(next, alternates.get(before) ?? "");
    alternates.delete(before);
    const clues = p.clues.slice();
    clues[i] = next;
    p = { ...p, clues };
  }
  function swap(i: number, text: string, uncertain = false) {
    const previous = p.clues[i];
    change({ text, uncertain }, i);
    alternates.set(p.clues[i], previous.text);
    if (!editing) lastChoice = { index: i, previous, proposal: text };
  }
  function undoChoice() {
    if (!lastChoice) return;
    const { index, previous, proposal } = lastChoice;
    change(previous, index);
    alternates.set(p.clues[index], proposal);
  }
  function done() {
    if (busy) return;
    editing = false;
    if (clue && !proof.invalid[id] && clue.text.trim() && !clue.uncertain)
      change({ text: normalizeBlanks(clue.text.trim()) });
  }
  function nextFix() {
    const next = proof.pending.findIndex((required, n) => required && n !== id);
    done();
    if (next >= 0) edit(next);
  }
  function restructure(next: Puzzle) {
    originalLayout = false;
    retryMessage = "";
    lastChoice = null;
    p = next.kind === "crossword" ? crossword(next) : next;
    sources = pictures(p);
    clearPhotos();
    closeup = "";
    select(Math.min(cell, p.rows * p.cols - 1));
  }
  function setCell(value: string) {
    if (busy) return;
    if (value === "clue") {
      const across = p.direction === "rtl" ? "left" : "right";
      const dirs: Direction[] = [across, "down", ...directions];
      const dir =
        dirs.find(
          (d) =>
            proof.grid.empty(step(p, cell, d)) &&
            !p.clues.some((c) => c.cell === cell && c.dir === d),
        ) ?? across;
      const extra: Clue = { dir, start: step(p, cell, dir), cell, text: "", uncertain: true };
      restructure({ ...p, blocks: p.blocks.filter((b) => b !== cell), clues: [...p.clues, extra] });
      edit(p.clues.length - 1);
    } else {
      const blocks = p.blocks.filter((b) => b !== cell);
      if (value === "block") blocks.push(cell);
      restructure({ ...p, blocks, clues: p.clues.filter((c) => c.cell !== cell) });
    }
  }
  function apply() {
    if (busy) return;
    if (p.rows === rows && p.cols === cols && p.kind === kind && p.direction === direction) {
      settings = false;
      return;
    }
    if (![cols, rows].every((n) => Number.isInteger(n) && n >= 2 && n <= 40)) return;
    const map = (i: number) =>
      i < 0 || i % p.cols >= cols || Math.floor(i / p.cols) >= rows
        ? -1
        : Math.floor(i / p.cols) * cols + (i % p.cols);
    const clues =
      kind !== p.kind
        ? []
        : p.clues
            .map((c) => ({
              ...c,
              cell: c.cell === null ? null : map(c.cell),
              start: map(c.start),
            }))
            .filter((c) => c.cell !== -1);
    restructure({
      ...p,
      title: p.title === "New " + p.kind ? "New " + kind : p.title,
      rows,
      cols,
      kind,
      direction,
      blocks: p.blocks.map(map).filter((i) => i >= 0),
      clues,
    });
    settings = false;
  }
  async function retryClues() {
    if (busy || !retryIds.length) return;
    retrying = true;
    busy = true;
    retryMessage = "";
    const targets = [...retryIds];
    try {
      const { results, notice } = await rereadClues(initial, targets, retryController.signal);
      let added = 0,
        choices = 0;
      for (const { index, clue: reading } of results) {
        if (!reading.text) continue;
        const previous = p.clues[index].text;
        if (previous.trim() && previous !== reading.text) {
          // Two plausible readings need a choice. Preserve the text in play.
          alternates.set(p.clues[index], reading.text);
          choices++;
        } else {
          if (!previous.trim()) added++;
          change({ text: reading.text, uncertain: reading.uncertain }, index);
        }
      }
      scanNotice = notice || (initial.scan && initial.scan.confidence < 0.65 ? initial.notice : "");
      retryMessage = choices
        ? `${choices} ${choices === 1 ? "clue has" : "clues have"} another reading. Tap Use to switch.`
        : added
          ? `Filled ${added} missing ${added === 1 ? "clue" : "clues"}.`
          : "No changes to the text.";
    } catch (e) {
      if (!retryController.signal.aborted) scanNotice = (e as Error).message;
    } finally {
      retrying = false;
      busy = false;
    }
  }
  async function readDetail(file?: File) {
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) {
      message = "Choose a close-up under 30 MB.";
      return;
    }
    busy = true;
    message = "";
    try {
      const url = URL.createObjectURL(file);
      if (sourceOverride[id]) URL.revokeObjectURL(sourceOverride[id]);
      sourceOverride[id] = url;
      closeup = url;
      change({ uncertain: true });
      const reading = await detail(file);
      swap(id, reading.text, reading.uncertain);
    } catch (e) {
      message = (e as Error).message;
    } finally {
      busy = false;
    }
  }
  function fixGrid() {
    pane = "grid";
    compare = false;
    if (proof.orphan >= 0) select(proof.orphan);
    else settings = true;
    window.scrollTo({ top: 0 });
  }
  async function finish() {
    if (busy || settings) return;
    const chosen = displayName(player);
    if (!chosen) {
      nameField.requestName();
      return;
    }
    const game = roomPuzzle(p);
    if (!game) return;
    busy = true;
    creating = true;
    creationError = "";
    try {
      await onStart({ ...game, sources }, chosen);
    } catch (e) {
      creationError = (e as Error).message;
    } finally {
      busy = false;
      creating = false;
    }
  }
  function coordinates(index: number) {
    return "Row " + (Math.floor(index / p.cols) + 1) + ", column " + ((index % p.cols) + 1);
  }
</script>

<div class="spread top">
  <button class="subtle" disabled={busy} onclick={() => (discard = true)}
    ><ArrowLeft size={18} />Back</button
  >
  <div class="line">
    <button class="subtle" onclick={() => (full = draft.image)}><Image size={17} />Original</button>
    <button class="subtle" disabled={busy} onclick={onUpload}
      ><RefreshCw size={16} />New photo</button
    >
  </div>
</div>
<div class="heading">
  <div>
    <h1>{proof.ready ? "Ready to play" : proof.count ? "Finish the scan" : "Set up the grid"}</h1>
    <p>
      {p.cols} × {p.rows} · {p.clues.length} clues · {p.direction === "rtl"
        ? "Right to left"
        : "Left to right"}
    </p>
  </div>
  <div class="bird"><Cover index={0} /></div>
</div>
{#if scanNotice}<p class="error">{scanNotice}</p>{/if}
<div class="names">
  <label
    >Room name<input
      placeholder={base.title}
      maxlength="120"
      dir="auto"
      value={p.title}
      onfocus={(e) => e.currentTarget.select()}
      oninput={(e) => (p = { ...p, title: e.currentTarget.value })}
    /></label
  >
  <DisplayName bind:this={nameField} bind:value={player} disabled={creating} />
</div>
{#if onSignup && !creating}
  <div class="signup">
    <SignupPrompt scan signup={() => onSignup?.(player)} />
  </div>
{/if}

<div class={["review", "on-" + pane]}>
  <section class="readings">
    <div class="views">
      <button
        aria-pressed={pane === "clues"}
        onclick={() => {
          pane = "clues";
          settings = false;
        }}
      >
        <ScanText size={17} />Clues
      </button>
      <button aria-pressed={pane === "grid"} onclick={() => (pane = "grid")}>
        <Grid2X2 size={17} />Grid
      </button>
    </div>
    <div class="list">
      {#if proof.count}
        <p class="note required">
          {proof.count}
          {proof.count === 1 ? "clue needs" : "clues need"} text or a valid arrow. Tap a row to fix it.
        </p>
      {:else if !proof.ready}
        <p class="note required">Some squares have no answer. Check the grid to continue.</p>
      {:else if suggested.length}
        <p class="note">
          These clues were harder to read. Edit them if you like, or start playing now.
        </p>
      {:else}
        <p class="note">Tap any clue to edit it, or open your room now.</p>
      {/if}
      <div class="filters">
        {#if issues.length}<button aria-pressed={filtered} onclick={() => (filtered = true)}>
            {proof.count ? "Fix" : "Suggestions"} ({issues.length})
          </button>{/if}
        <button
          aria-label={`All clues (${p.clues.length})`}
          aria-pressed={!filtered || !issues.length}
          onclick={() => (filtered = false)}
          ><span>All<span class="wide-label"> clues</span> ({p.clues.length})</span></button
        >
        {#if retryIds.length}
          <button
            class="retry"
            disabled={busy}
            onclick={retryClues}
            aria-label={`Reread ${retryIds.length} ${retryIds.length === 1 ? "clue" : "clues"} from photo`}
          >
            {#if retrying}<LoaderCircle size={15} class="spin" />Reading…{:else}<RefreshCw
                size={15}
              />Reread<span class="wide-label">{retryIds.length}</span>{/if}
          </button>
        {/if}
      </div>
      {#if retryMessage}<p class="note" role="status">{retryMessage}</p>{/if}
      <div class="sheet rows">
        {#each visible as i (i)}
          {const item = $derived(p.clues[i])}
          {const crop = $derived(item.cell !== null ? sources[item.cell] : "")}
          {const alternative = $derived(alternates.get(item))}
          {const parts = $derived(
            item.cell !== null ? proof.grid.entries[item.cell]?.clues : undefined,
          )}
          <div class="item">
            <button
              class="reading"
              disabled={busy}
              onclick={() => edit(i)}
              aria-label={"Edit clue " + (i + 1) + ", " + spokenClue(item.text)}
            >
              {#if crop}<img src={crop} alt="" />{/if}
              <span class="result">
                <span class="caption">
                  {symbols[item.dir]}
                  {item.number
                    ? item.number + (item.dir === "down" ? " Down" : " Across")
                    : "Clue " + (i + 1)}
                  {#if parts && parts.length > 1}
                    · {parts[0] === i ? "Top" : "Bottom"}{/if}
                  · {proof.grid.words[i].length} letters
                </span>
                <bdi><ClueText text={item.text || "Add missing text"} /></bdi>
                {#if proof.invalid[i]}<span class="issue">{proof.invalid[i]}</span>{/if}
              </span>
              <Pencil size={16} />
            </button>
            {#if alternative && alternative !== item.text}
              <button class="other" disabled={busy} onclick={() => swap(i, alternative)}>
                <ArrowLeftRight size={15} /> Use <bdi><ClueText text={alternative} /></bdi>
              </button>
            {/if}
          </div>
        {:else}
          <p class="note">Open the grid and tap a square to add a clue.</p>
        {/each}
      </div>
    </div>
  </section>
  <section class="sheet structure">
    <div class="spread">
      <h2>{compare ? "Print" : "Grid"}</h2>
      {#if !compare}<button
          class="icon"
          aria-label={enlarged ? "Fit grid" : "Enlarge grid"}
          onclick={() => (enlarged = !enlarged)}
        >
          {#if enlarged}<ZoomOut size={20} />{:else}<ZoomIn size={20} />{/if}
        </button>{/if}
      {#if draft.image}
        <button
          class="subtle"
          onclick={() => {
            compare = !compare;
            settings = false;
          }}
        >
          {compare ? "Show grid" : "Compare print"}
        </button>
      {/if}
      <button
        class="subtle"
        onclick={() => {
          compare = false;
          settings = !settings;
        }}
        aria-pressed={settings}><Settings2 size={16} />{settings ? "Close" : "Settings"}</button
      >
    </div>
    {#if compare}
      <label class="line"
        >Zoom<input type="range" min="1" max="4" step="0.25" bind:value={photoZoom} /></label
      >
      <div class="original">
        <img
          src={draft.image}
          alt="Printed page beside the transcription"
          style:width={photoZoom * 100 + "%"}
        />
      </div>
    {:else}
      {#if settings}
        <form
          id="grid-settings"
          class="options"
          onsubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <label>Columns<input type="number" required min="2" max="40" bind:value={cols} /></label>
          <label>Rows<input type="number" required min="2" max="40" bind:value={rows} /></label>
          <label
            >Type<select bind:value={kind}
              ><option value="crossword">Crossword</option><option value="arrowword"
                >Arrowword</option
              ></select
            ></label
          >
          <label
            >Language flow<select bind:value={direction}
              ><option value="ltr">Left to right</option><option value="rtl">Right to left</option
              ></select
            ></label
          >
          <p>
            Changing puzzle type clears the clues. Resizing removes squares outside the new grid.
          </p>
          <button
            class="btn small secondary"
            type="button"
            onclick={() => {
              settings = false;
              rows = p.rows;
              cols = p.cols;
              direction = p.direction;
              kind = p.kind;
            }}>Cancel</button
          >
        </form>
      {/if}
      <div class="grid-area">
        <div class={["grid", { enlarged }]} style:--cols={p.cols}>
          {#each proof.grid.entries as e, i (i)}
            <button
              aria-label={coordinates(i)}
              class={{
                blocked: e.blocked,
                chosen: i === cell,
                pending: e.clues.some((idx) => proof.pending[idx]),
                filled: !!e.clues.length,
                highlight: path.includes(i),
              }}
              onclick={() => select(i)}
            >
              {#if e.clues.length}
                {#each e.clues as n (n)}<span>{symbols[p.clues[n].dir]}</span>{/each}
              {:else if p.kind === "crossword"}
                {p.clues.find((c) => c.start === i)?.number ?? ""}
              {:else if clue?.start === i}
                {symbols[clue.dir]}
              {/if}
            </button>
          {/each}
        </div>
      </div>
      <div class="spread tools">
        <span class="label">{coordinates(cell)}</span>
        <select
          disabled={busy}
          aria-label="Square type"
          value={entry.blocked ? "block" : entry.clues.length ? "clue" : "letter"}
          onchange={(e) => setCell(e.currentTarget.value)}
        >
          <option value="letter">Letter</option><option value="block">Block</option>
          {#if p.kind === "arrowword"}<option value="clue">Clue</option>{/if}
        </select>
      </div>
      {#if clue}<button class="btn secondary edit" onclick={() => edit(id)}
          >Edit clue {id + 1}<ArrowRight size={17} /></button
        >{/if}
      {#if proof.orphan >= 0}<button class="error" onclick={() => select(proof.orphan)}
          >{coordinates(proof.orphan)} has no answer. Check this square.</button
        >{/if}
    {/if}
  </section>
</div>
<div class="finish">
  {#if lastChoice && !busy}<div class="spread undo" role="status">
      Updated clue {lastChoice.index + 1}<button class="text" onclick={undoChoice}>Undo</button>
    </div>{/if}
  {#if creationError}<p class="error" role="alert">{creationError}</p>{/if}
  {#if settings}
    <button class="btn" disabled={busy} type="submit" form="grid-settings"
      >Apply grid <Check size={18} /></button
    >
  {:else if proof.count}
    <button class="btn" disabled={busy} onclick={() => edit(proof.pending.indexOf(true))}
      >Fix {proof.count} {proof.count === 1 ? "clue" : "clues"} <ArrowRight size={18} /></button
    >
  {:else if !proof.ready}
    <button class="btn" disabled={busy} onclick={fixGrid}>Fix grid <Grid2X2 size={18} /></button>
  {:else}
    <button class="btn" disabled={busy} onclick={finish}>
      {#if creating}<LoaderCircle size={18} class="spin" />Opening room…{:else}Create room <ArrowRight
          size={19}
        />{/if}
    </button>
  {/if}
</div>
{#if editing}
  <Dialog title="Edit clue" close={done}>
    <div class="stack editor">
      <div class="spread">
        <strong>{id + 1} of {p.clues.length}</strong>
        <div class="line">
          <button
            class="icon"
            aria-label="Previous clue"
            disabled={busy || !p.clues.length}
            onclick={() => pick(id - 1)}><ChevronLeft /></button
          >
          <button
            class="icon"
            aria-label="Next clue"
            disabled={busy || !p.clues.length}
            onclick={() => pick(id + 1)}><ChevronRight /></button
          >
        </div>
      </div>
      {#if clue}
        {#if ids.length > 1}
          <div class="line">
            {#each ids as n, i (n)}
              <button
                aria-pressed={id === n}
                class={["subtle", { tab: id === n }]}
                onclick={() => pick(n)}
                >{p.kind === "arrowword"
                  ? i
                    ? "Bottom"
                    : "Top"
                  : p.clues[n].dir === "down"
                    ? "Down"
                    : "Across"}
                {symbols[p.clues[n].dir]}</button
              >
            {/each}
          </div>
        {/if}
        {#if closeup || tile || draft.image}
          <button
            class="crop"
            onclick={() => (full = closeup || draft.image)}
            title="View original"
          >
            <img src={closeup || tile || draft.image} alt="Original print" />
            <span>View photo</span>
          </button>
        {/if}
        {#if clue.cell === null}<strong
            >{clue.number} {clue.dir === "down" ? "Down" : "Across"} · {path.length} letters</strong
          >{/if}
        <label
          >Clue text<textarea
            dir="auto"
            rows="2"
            maxlength="500"
            placeholder="Type the printed clue"
            onkeydown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                nextFix();
              }
            }}
            value={displayClue(clue.text)}
            oninput={(e) => change({ text: e.currentTarget.value })}
            disabled={busy}></textarea></label
        >
        {#if alt && alt !== clue.text}
          <button class="alt" disabled={busy} onclick={() => swap(id, alt)}
            >Use other reading <bdi><ClueText text={alt} /></bdi></button
          >
        {/if}
        <button class="subtle detail" disabled={busy} onclick={() => input?.click()}>
          {#if busy}<LoaderCircle class="spin" />Reading…{:else}<Camera size={18} />Read a close-up
            of this clue{/if}
        </button>
        {#if clue.cell !== null}
          <div class="options">
            <label
              >First letter<select
                disabled={busy}
                value={clue.start}
                onchange={(e) => change({ start: Number(e.currentTarget.value) })}
              >
                {#each directions as d (d)}
                  {const pos = $derived(step(p, cell, d))}
                  {#if proof.grid.empty(pos)}<option value={pos}>{symbols[d]} {d} of clue</option
                    >{/if}
                {/each}
              </select></label
            >
            <label
              >Answer goes<select
                disabled={busy}
                value={clue.dir}
                onchange={(e) => change({ dir: e.currentTarget.value as Direction })}
              >
                {#each directions as d (d)}<option value={d}>{symbols[d]} {d}</option>{/each}
              </select></label
            >
          </div>
          <div class="spread">
            {#if ids.length === 1}<button
                disabled={busy}
                class="text"
                onclick={() => setCell("clue")}>Split clue</button
              >
            {:else}<button
                disabled={busy}
                class="text"
                onclick={() => {
                  editing = false;
                  restructure({ ...p, clues: p.clues.filter((_, i) => id !== i) });
                }}>Remove this half</button
              >{/if}
            <span>{path.length} letters</span>
          </div>
        {/if}
        {#if message || proof.invalid[id]}<p class="error">{message || proof.invalid[id]}</p>{/if}
        <input
          type="file"
          accept="image/*"
          bind:this={input}
          onchange={(e) => {
            void readDetail(e.currentTarget.files?.[0]);
            e.currentTarget.value = "";
          }}
        />
      {:else}
        <p>
          Tap a clue in the grid or use the arrows above. To add a clue, select a square and change
          its type.
        </p>
      {/if}

      <div class="line save">
        {#if proof.pending.some((value, n) => value && n !== id)}
          <button class="btn secondary" disabled={busy || proof.pending[id]} onclick={nextFix}
            >Next fix <ArrowRight size={17} /></button
          >
        {/if}
        <button class="btn" disabled={busy} onclick={done}>Done <Check size={17} /></button>
      </div>
    </div>
  </Dialog>
{/if}
{#if discard}
  <Dialog title="Leave review?" close={() => (discard = false)}>
    <div class="stack">
      <p>This scan and your corrections haven’t been saved yet.</p>
      <button class="btn" onclick={() => (discard = false)}>Keep reviewing</button>
      <button class="text" onclick={onCancel}>Discard this scan</button>
    </div>
  </Dialog>
{/if}
{#if full}
  <Dialog title="Original print" wide close={() => (full = "")}>
    <label class="line"
      >Zoom<input type="range" min="1" max="4" step="0.25" bind:value={photoZoom} /></label
    >
    <div class="original">
      <img src={full} alt="Full original" style:width={photoZoom * 100 + "%"} />
    </div>
  </Dialog>
{/if}

<style>
  .top {
    margin: 10px 0 16px;
    border-bottom: 1.5px solid var(--ink);
    padding-bottom: 7px;
  }
  @media (max-width: 365px) {
    .top .line {
      gap: 5px;
    }
    .top .subtle {
      font-size: 14px;
      gap: 4px;
    }
  }
  .top .subtle {
    padding-inline: 4px;
  }
  .heading {
    margin: 14px 0;
  }
  .heading p {
    margin-top: 5px;
    font-size: 15px;
  }
  .heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .bird {
    width: clamp(80px, 23vw, 130px);
    flex-shrink: 0;
    line-height: 0;
  }
  .heading h1 {
    font-size: clamp(29px, 7.3vw, 50px);
  }
  .names {
    display: grid;
    grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr);
    gap: 12px;
    margin-top: 10px;
  }
  .signup {
    margin-top: 16px;
  }
  .reading,
  .item {
    min-width: 0;
  }
  .item + .item {
    border-top: 1px solid var(--line);
  }
  .item {
    padding: 12px 14px;
  }
  .reading {
    width: 100%;
    justify-content: flex-start;
    text-align: left;
    gap: 14px;
  }
  .reading img {
    width: clamp(66px, 18vw, 84px);
    aspect-ratio: 1;
    object-fit: contain;
    border-radius: 5px;
  }
  .reading .result {
    display: grid;
    flex: 1;
    gap: 4px;
    min-width: 0;
  }
  .result bdi {
    font:
      600 18px/1.32 "Karla Variable",
      "Heebo Variable",
      sans-serif;
    overflow-wrap: anywhere;
    text-align: start;
  }
  .reading:hover bdi {
    text-decoration: underline;
    text-decoration-color: var(--action);
  }
  .caption {
    font-size: 14px;
    color: var(--muted);
    font-weight: 650;
  }
  .issue {
    color: var(--error);
    font-size: 14px;
  }
  .other {
    font-weight: 700;
    color: var(--action);
    display: flex;
    justify-content: flex-start;
    text-align: start;
    gap: 6px;
    background: var(--action-soft);
    border-radius: 8px;
    margin: 8px 0 0 auto;
    padding: 8px 10px;
    min-height: 40px;
    max-width: 100%;
  }
  .other bdi {
    font-size: 16px;
    overflow-wrap: anywhere;
  }
  .note {
    font-size: 15px;
    margin: 0 0 10px;
  }
  .note.required {
    background: var(--error-soft);
    color: var(--error);
    padding: 10px 12px;
    border-radius: 10px;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 12px;
    align-items: baseline;
    margin-bottom: 8px;
  }
  .filters .retry {
    margin-inline-start: auto;
    color: var(--action);
    gap: 4px;
  }
  .filters button {
    font-weight: 700;
    border-bottom: 3px solid transparent;
    font-size: 15px;
    padding: 7px 0;
  }
  @media (max-width: 370px) {
    .filters .wide-label {
      display: none;
    }
    .filters {
      column-gap: 8px;
    }
    .filters button {
      font-size: 14px;
    }
  }
  .filters button[aria-pressed="true"] {
    border-color: var(--action);
    color: var(--action);
  }
  .readings {
    min-width: 0;
  }
  .save .btn {
    flex: 1;
  }
  .views {
    display: flex;
    gap: 4px;
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--paper);
    padding: 13px 0;
  }
  .views button {
    flex: 1;
    border-radius: 10px;
    font-weight: 750;
    min-height: 44px;
    font-size: 15px;
  }
  .views button[aria-pressed="true"] {
    background: var(--ink);
    color: var(--white);
  }
  .review .structure {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 11px;
    padding: 13px;
    align-content: start;
    min-width: 0;
  }
  h2 {
    font-size: 24px;
  }
  .structure h2 {
    display: none;
  }
  .structure .spread {
    flex-wrap: wrap;
    gap: 3px;
  }
  .structure .subtle {
    padding-inline: 5px;
    gap: 4px;
    font-size: 14px;
  }
  .structure .subtle[aria-pressed="true"],
  .tab {
    background: var(--coral);
  }
  .options {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 9px;
    align-items: center;
  }
  .options p {
    font-size: 14px;
  }
  .options select {
    padding-inline: 5px;
    font-size: 16px;
  }
  .grid-area {
    overflow: auto;
    max-height: 56dvh;
  }
  .grid {
    width: min(100%, 510px);
    margin: auto;
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    border: 1px solid var(--ink);
    background: var(--ink);
    gap: 1px;
    container-type: inline-size;
  }
  .grid.enlarged {
    width: calc(var(--cols) * 43px);
  }
  .grid button {
    background: var(--white);
    aspect-ratio: 1;
    line-height: 1;
    flex-direction: column;
    font-size: min(16px, calc(44cqw / var(--cols)));
    gap: 0;
    min-width: 0;
    overflow: hidden;
  }
  .grid .blocked {
    background: var(--ink);
  }
  .grid .filled {
    background: var(--clue);
  }
  .grid .pending {
    background: var(--gold);
  }
  .grid .highlight {
    background: var(--word);
  }
  .grid .chosen {
    outline: 2px solid var(--action);
    outline-offset: -2px;
    background: var(--coral);
  }
  .tools select {
    width: 114px;
  }
  .crop {
    padding: 7px;
    background: var(--wash);
    border-radius: 9px;
    justify-content: space-evenly;
    font-weight: 700;
    font-size: 15px;
  }
  .crop img {
    width: min(55%, 170px);
    height: clamp(110px, 15dvh, 170px);
    object-fit: contain;
  }
  .crop span {
    display: flex;
    gap: 5px;
    align-items: center;
    flex-wrap: wrap;
    justify-content: center;
  }
  textarea {
    font-size: 20px;
    line-height: 1.24;
    display: block;
  }
  .alt {
    background: var(--word-soft);
    padding: 10px;
    justify-content: space-between;
    border-radius: 9px;
    overflow-wrap: anywhere;
  }
  .detail {
    min-height: 40px;
    padding: 4px;
    color: var(--action);
  }
  input[type="range"] {
    padding: 0;
    accent-color: var(--action);
  }
  .original {
    max-height: 65dvh;
    overflow: auto;
  }
  .original img {
    display: block;
  }
  .finish {
    position: sticky;
    bottom: 0;
    z-index: 2;
    background: var(--paper);
    padding: 11px 0 calc(12px + env(safe-area-inset-bottom));
    text-align: center;
  }
  .finish .undo {
    padding: 0 4px;
    font-weight: 650;
  }
  .finish .btn {
    width: 100%;
  }

  .finish .error {
    margin-bottom: 10px;
  }
  @media (max-width: 830px) {
    .review.on-clues .readings {
      position: relative;
    }
    .review.on-grid .list,
    .review.on-clues .structure {
      display: none;
    }
    .finish {
      position: fixed;
      left: 0;
      right: 0;
      padding-inline: 18px;
      border-top: 1px solid var(--line);
    }
    .review {
      padding-bottom: calc(124px + env(safe-area-inset-bottom));
    }
    .reading img {
      max-width: 70px;
    }
    .heading {
      margin: 10px 0;
    }
  }
  @media (min-width: 831px) {
    .views {
      display: none;
    }
    .structure h2 {
      display: block;
    }
    .review {
      display: grid;
      grid-template-columns: 1.05fr 1fr;
      gap: 26px;
      margin-top: 22px;
      align-items: start;
    }
    .structure {
      grid-area: 1/1;
      position: sticky;
      top: 14px;
    }
    .readings {
      grid-area: 1/2;
    }
    .structure {
      max-height: calc(100dvh - 32px);
      overflow: auto;
    }
    .grid-area {
      max-height: 55dvh;
    }
    .finish {
      margin-left: auto;
      width: calc((100% - 26px) / 2.05);
    }
    .names {
      grid-template-columns: 2fr 1fr;
    }
    .heading {
      margin: 0;
    }
  }
  @media (max-width: 365px) {
    .heading .bird {
      width: 66px;
    }
    .heading h1 {
      font-size: 26px;
    }
    .item {
      padding: 10px;
    }
    .reading {
      gap: 9px;
    }
    .caption {
      font-size: 13px;
    }
  }
</style>
