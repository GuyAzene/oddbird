<script lang="ts">
  import { blankLabel, blankLine, displayClue } from "./blanks";

  let { text }: { text: string } = $props();
  const parts = $derived(displayClue(text).split(blankLine));
</script>

{#each parts as part, i (i)}
  {#if i}<span class="blank" role="img" aria-label={blankLabel(text)}>{blankLine}</span>{/if}{part}
{/each}

<style>
  /* Keep a copyable character, but draw a single baseline at every zoom. */
  .blank {
    display: inline-block;
    width: 1.15em;
    height: 0;
    overflow: hidden;
    border-bottom: max(1px, 0.09em) solid currentColor;
  }
</style>
