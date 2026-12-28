<script lang="ts">
  import { type Snippet } from "svelte";
  import { fitViewport } from "./viewport";
  import { X } from "@lucide/svelte";
  let {
    title,
    close,
    children,
    actions,
    wide = false,
  }: {
    title: string;
    close: () => void;
    children: Snippet;
    actions?: Snippet;
    wide?: boolean;
  } = $props();
  const heading = $props.id();
  // With the software keyboard open Safari can still pan its visual viewport
  // when a swipe starts over a control or a scrollable area reaches its edge.
  function containSwipes(element: HTMLDialogElement) {
    let x = 0,
      y = 0;
    function start(event: TouchEvent) {
      x = event.touches[0].clientX;
      y = event.touches[0].clientY;
    }
    function move(event: TouchEvent) {
      if (!event.cancelable || event.touches.length !== 1) return;
      const point = event.touches[0];
      const dy = y - point.clientY;
      if (Math.abs(dy) <= Math.abs(x - point.clientX)) return;
      for (const target of event.composedPath()) {
        if (target === element) break;
        if (!(target instanceof HTMLElement)) continue;
        const range = target.scrollHeight - target.clientHeight;
        if (range <= 0 || !["auto", "scroll"].includes(getComputedStyle(target).overflowY))
          continue;
        if (dy > 0 ? target.scrollTop < range - 0.5 : target.scrollTop > 0) return;
      }
      event.preventDefault();
    }
    element.addEventListener("touchstart", start, { passive: true });
    element.addEventListener("touchmove", move, { passive: false });
    return () => {
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", move);
    };
  }
  function open(element: HTMLDialogElement) {
    // A clue editor can open a second sheet for the original photo.
    // Freeze the page only once and restore its position after the last sheet.
    const body = document.body;
    if (!document.querySelector("dialog[open]")) {
      body.style.setProperty("--page-top", -window.scrollY + "px");
    }
    element.showModal();
    element.querySelector<HTMLInputElement>("[data-focus]")?.focus({ preventScroll: true });
    return () => {
      element.close();
      if (!document.querySelector("dialog[open]")) {
        const y = -parseFloat(body.style.getPropertyValue("--page-top"));
        body.style.removeProperty("--page-top");
        body.style.removeProperty("--dialog-offset");
        window.scrollTo({ top: y, behavior: "instant" });
      }
    };
  }
</script>

<dialog
  {@attach fitViewport}
  {@attach containSwipes}
  {@attach open}
  aria-labelledby={heading}
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
>
  <div class={["panel", { wide }]}>
    <div class="spread">
      <h2 id={heading}>{title}</h2>
      <button class="icon" aria-label="Close" onclick={close}><X size={22} /></button>
    </div>
    <div class="content">{@render children()}</div>
    {#if actions}
      <div class="actions">{@render actions()}</div>
    {/if}
  </div>
</dialog>

<style>
  :global(html:has(dialog[open])),
  :global(body:has(dialog[open])) {
    overflow: hidden;
    overscroll-behavior: none;
  }
  :global(body:has(dialog[open])) {
    position: fixed;
    inset-inline: 0;
    top: calc(var(--page-top, 0px) + var(--dialog-offset, 0px));
  }
  dialog {
    position: fixed;
    inset: var(--view-top, 0px) 0 auto;
    width: 100%;
    max-width: none;
    height: var(--view-height, 100dvh);
    max-height: none;
    margin: 0;
    padding: 0;
    background: transparent;
    color: var(--ink);
    border: 0;
    overflow: clip;
    overscroll-behavior: none;
  }
  dialog[open] {
    display: flex;
    justify-content: center;
    align-items: center;
  }
  dialog::backdrop {
    background: #281b3566;
    touch-action: none;
  }
  .panel {
    display: flex;
    flex-direction: column;
    width: min(460px, 94vw);
    max-height: min(92dvh, 100%);
    border: 2px solid var(--ink);
    border-radius: 20px;
    background: var(--paper);
    padding: 23px 25px 28px;
    box-shadow: 3px 5px var(--ink);
  }
  .panel.wide {
    width: min(920px, 94vw);
  }
  .spread {
    flex: none;
    margin-bottom: 10px;
  }
  .icon {
    background: var(--white);
    border: 1.5px solid currentColor;
  }
  .content {
    min-height: 0;
    overflow: auto;
    overscroll-behavior: none;
    margin: 0 -6px;
    padding: 5px 6px;
    scroll-padding: 6px;
  }
  .actions {
    flex: none;
    margin-top: 12px;
  }
  @media (max-width: 640px) {
    .panel,
    .panel.wide {
      width: 100%;
      align-self: flex-end;
      border-radius: 22px 22px 0 0;
      border-bottom: 0;
      padding: 18px 18px calc(18px + env(safe-area-inset-bottom));
      box-shadow: none;
    }
  }
  :global(dialog[data-compact]) .panel {
    max-height: 100%;
    padding-block: 8px max(10px, env(safe-area-inset-bottom));
  }
  :global(dialog[data-keyboard]) .panel {
    padding-bottom: 10px;
  }
  @media (max-width: 640px) {
    dialog:global([data-keyboard]) {
      /* Continue the paper behind Safari's floating keyboard controls. */
      box-shadow: 0 var(--view-height) var(--paper);
    }
  }
  :global(dialog[data-compact]) .spread {
    margin-bottom: 0;
  }
  :global(dialog[data-compact]) .actions {
    margin-top: 5px;
  }
</style>
