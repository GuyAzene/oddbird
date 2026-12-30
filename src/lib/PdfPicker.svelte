<script lang="ts">
  import { onMount } from "svelte";
  import { ChevronLeft, ChevronRight, LoaderCircle, ScanLine } from "@lucide/svelte";
  import Dialog from "./Dialog.svelte";
  import { openPdf, renderPage, type OpenPdf } from "./pdf";

  let {
    file,
    close,
    scan,
  }: {
    file: File;
    close: (message?: string) => void;
    scan: (source: HTMLCanvasElement) => void;
  } = $props();

  let pdf = $state.raw<OpenPdf>();
  let number = $state<number | undefined>(1);
  let preview = $state.raw<HTMLCanvasElement>();
  let failed = $state(false);
  const count = $derived(pdf?.document.numPages ?? 0);
  const valid = $derived(
    number != null && Number.isInteger(number) && number >= 1 && number <= count,
  );
  const title = $derived(!pdf ? "Opening PDF" : count > 1 ? "Choose a page" : "Check the page");

  onMount(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void openPdf(file, signal).then(
      (doc) => {
        if (!signal.aborted) pdf = doc;
      },
      (err: Error) => {
        if (!signal.aborted) close(err.message);
      },
    );
    return () => controller.abort();
  });

  $effect(() => {
    const doc = pdf;
    const page = number;
    preview = undefined;
    failed = false;
    if (!doc || !valid || !page) return;
    const controller = new AbortController();
    const { signal } = controller;
    void renderPage(doc, page, signal).then(
      (canvas) => {
        if (!signal.aborted) preview = canvas;
      },
      () => {
        if (!signal.aborted) failed = true;
      },
    );
    return () => controller.abort();
  });
</script>

<Dialog {title} close={() => close()}>
  {#if !pdf}
    <div class="line" role="status"><LoaderCircle class="spin" />Preparing your preview…</div>
  {:else}
    <div class="preview" aria-live="polite">
      {#if !valid}
        <p>Enter a page from 1 to {count}.</p>
      {:else if failed}
        <p class="error" role="alert">
          Couldn’t display this page. Try another page or a screenshot.
        </p>
      {:else if preview}
        <div
          class="paper"
          role="img"
          aria-label={`Preview of page ${number}`}
          {@attach (node) => {
            if (preview) node.replaceChildren(preview);
          }}
        ></div>
      {:else}
        <div class="line" role="status"><LoaderCircle class="spin" />Loading page {number}…</div>
      {/if}
    </div>
  {/if}
  {#snippet actions()}
    {#if pdf}
      {#if count > 1}
        <div class="spread">
          <button
            class="icon"
            aria-label="Previous page"
            disabled={!valid || number === 1}
            onclick={() => (number = number! - 1)}><ChevronLeft /></button
          >
          <label
            >Page <input
              type="number"
              inputmode="numeric"
              aria-label="Page number"
              min="1"
              max={count}
              bind:value={number}
            />
            of {count}</label
          >
          <button
            class="icon"
            aria-label="Next page"
            disabled={!valid || number === count}
            onclick={() => (number = number! + 1)}><ChevronRight /></button
          >
        </div>
      {/if}
      <p>You’ll use 1 scan for this page.</p>
      <button class="btn" disabled={!preview || !valid} onclick={() => preview && scan(preview)}>
        <ScanLine size={20} />Scan page{valid && count > 1 ? " " + number : ""}
      </button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .preview,
  .paper {
    display: grid;
    place-items: center;
    height: clamp(90px, min(49dvh, var(--view-height, 100dvh) - 230px), 435px);
    min-width: 0;
    width: 100%;
    background: var(--wash);
    border-radius: 10px;
    overflow: hidden;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  }
  .paper {
    padding: 8px;
  }
  .paper :global(canvas) {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    box-shadow: 0 1px 4px #281b3530;
  }
  .spread {
    gap: 3px;
    margin-bottom: 10px;
  }
  .icon {
    border: 1.5px solid var(--ink);
    background: var(--white);
  }
  label {
    display: flex;
    gap: 7px;
    align-items: center;
    white-space: nowrap;
  }
  input {
    margin: 0;
    width: 4em;
    text-align: center;
    padding: 4px;
    appearance: textfield;
  }
  input::-webkit-inner-spin-button {
    display: none;
  }
  .btn {
    width: 100%;
  }
  p {
    font-size: 15px;
    text-align: center;
    margin: 0 0 11px;
  }
</style>
