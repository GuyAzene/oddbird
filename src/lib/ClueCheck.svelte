<script lang="ts">
  import { Check, ChevronLeft, ChevronRight, Pencil, ZoomIn } from "@lucide/svelte";
  import { symbols, type Clue } from "./puzzle";
  import ClueText from "./ClueText.svelte";
  import { displayClue, spokenClue } from "./blanks";

  let {
    clue,
    index,
    slot,
    photo,
    crop,
    pictureStart,
    alternative,
    invalid,
    words,
    position,
    count,
    busy,
    confirm,
    edit,
    zoom,
    move,
  }: {
    clue: Clue;
    index: number;
    slot: string;
    photo: string;
    crop: string;
    pictureStart?: string;
    alternative?: string;
    invalid: string;
    words: number;
    position: number;
    count: number;
    busy: boolean;
    confirm: (text: string) => void;
    edit: () => void;
    zoom: () => void;
    move: (amount: number) => void;
  } = $props();

  const differs = $derived(!!alternative && alternative !== clue.text);
  const label = $derived(
    clue.number ? clue.number + (clue.dir === "down" ? " Down" : " Across") : "Clue " + (index + 1),
  );

  // Mark the smallest differing span. Keep combining marks attached, and
  // compare the single displayed rule for a blank instead of its underscores.
  function split(text: string, other: string) {
    const parts = (s: string) => displayClue(s).match(/\P{M}\p{M}*|\p{M}+/gu) ?? [];
    const a = parts(text);
    const b = parts(other);
    const size = Math.min(a.length, b.length);
    let prefix = 0,
      suffix = 0;
    while (prefix < size && a[prefix] === b[prefix]) prefix++;
    while (suffix < size - prefix && a.at(-1 - suffix) === b.at(-1 - suffix)) suffix++;
    const end = a.length - suffix;
    return [a.slice(0, prefix).join(""), a.slice(prefix, end).join(""), a.slice(end).join("")];
  }
</script>

<div class="sheet check">
  <div class="spread">
    <strong aria-live="polite">
      {symbols[clue.dir]}
      {label}{slot ? " · " + slot : ""} · {words}
      {words === 1 ? "letter" : "letters"}
    </strong>
    {#if count > 1}
      <div class="nav">
        <button
          class="icon"
          aria-label="Previous flagged clue"
          disabled={busy}
          onclick={() => move(-1)}><ChevronLeft size={19} /></button
        >
        <span>{position + 1}/{count}</span>
        <button class="icon" aria-label="Next flagged clue" disabled={busy} onclick={() => move(1)}
          ><ChevronRight size={19} /></button
        >
      </div>
    {/if}
  </div>
  <div class="compare">
    {#if photo || crop}
      <button
        class="source"
        onclick={zoom}
        aria-label={pictureStart
          ? "Enlarge picture"
          : crop
            ? "Enlarge printed clue"
            : "View original page"}
      >
        <img src={crop || photo} alt="Original print" />
        <ZoomIn size={16} />
      </button>
    {/if}
    <div>
      <h3>
        {invalid || pictureStart
          ? "Check the arrow"
          : !clue.text
            ? "Missing text"
            : differs
              ? "Two readings"
              : alternative
                ? "Both reads match"
                : alternative === ""
                  ? "Found on reread"
                  : "Check the text"}
      </h3>
      <p>
        {invalid ||
          (pictureStart
            ? `The answer starts at ${pictureStart.toLowerCase()}. Does the arrow point ${clue.dir}?`
            : !clue.text
              ? "Type the clue or add a close-up."
              : differs
                ? "Tap the one that matches the print."
                : "Compare with the print to confirm.")}
      </p>
    </div>
  </div>
  {#if !invalid && clue.text}
    {#each differs ? [clue.text, alternative!] : [clue.text] as text, i (text)}
      {const action = $derived(differs ? (i ? "Use second" : "Use first") : "Confirm")}
      <button
        class="choice"
        disabled={busy}
        aria-label={action + " " + label + ", " + spokenClue(text)}
        onclick={() => confirm(text)}
      >
        <span
          >{#if !differs}<Check size={17} />{/if}{action}</span
        >
        <bdi
          >{#if differs}
            {const diff = $derived(split(text, i ? clue.text : alternative!))}
            <ClueText text={diff[0]} />{#if diff[1]}<mark><ClueText text={diff[1]} /></mark
              >{/if}<ClueText text={diff[2]} />
          {:else}<ClueText {text} />{/if}</bdi
        >
      </button>
    {/each}
  {/if}
  <button class="subtle" disabled={busy} onclick={edit}>
    <Pencil size={16} />{invalid ? "Fix arrow" : !clue.text ? "Add clue" : "Edit clue"}
  </button>
</div>

<style>
  .check {
    padding: 8px 16px 6px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 9px;
  }
  .spread {
    min-height: 42px;
    font-size: 15px;
    gap: 4px;
  }
  .nav,
  .choice span {
    display: flex;
    align-items: center;
    font-weight: 750;
    font-size: 14px;
    white-space: nowrap;
  }
  .nav {
    margin-right: -10px;
    color: var(--muted);
  }
  .compare {
    background: var(--paper);
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 12px;
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .source {
    position: relative;
    flex: none;
  }
  img {
    width: clamp(88px, 24vw, 116px);
    aspect-ratio: 1;
    object-fit: contain;
    border-radius: 5px;
  }
  .source :global(svg) {
    position: absolute;
    right: -6px;
    bottom: -6px;
    padding: 4px;
    width: 25px;
    height: 25px;
    background: var(--white);
    border: 1px solid var(--ink);
    border-radius: 50%;
  }
  h3 {
    font-size: 20px;
  }
  p {
    font-size: 15px;
    margin-top: 5px;
  }
  .choice {
    border: 1.5px solid var(--ink);
    border-radius: 10px;
    min-height: 56px;
    padding: 10px 12px;
    text-align: start;
    background: var(--white);
    box-shadow: 0 2px 0 var(--ink);
  }
  mark {
    background: var(--gold);
    color: inherit;
    border-radius: 3px;
  }
  .choice:hover,
  .choice:focus-visible {
    background: var(--action-soft);
  }
  .choice span {
    gap: 3px;
    color: var(--action);
  }
  bdi {
    flex: 1;
    overflow-wrap: anywhere;
    font-size: 19px;
    font-weight: 700;
    line-height: 1.3;
  }
  .subtle {
    color: var(--action);
    justify-self: center;
  }
  @media (max-width: 365px) {
    .check {
      padding-inline: 10px;
    }
    .compare {
      padding: 8px;
      gap: 12px;
    }
    .spread,
    p {
      font-size: 14px;
    }
    .nav .icon {
      width: 36px;
    }
    h3 {
      font-size: 18px;
    }
    .choice {
      padding: 8px;
    }
  }
</style>
