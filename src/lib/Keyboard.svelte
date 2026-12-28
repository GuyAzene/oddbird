<script lang="ts">
  import { Delete } from "@lucide/svelte";
  import { hebrewKeyRows } from "./answer";
  let { hebrew = $bindable(), press }: { hebrew: boolean; press: (key: string) => void } = $props();
  const keys = $derived(hebrew ? hebrewKeyRows : ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"]);
</script>

<div class="keys" role="group" aria-label="Puzzle keyboard" dir="ltr">
  {#each keys as row, i (row)}
    <div class="row">
      {#if (hebrew && i === 0) || (!hebrew && i === 2)}
        <button
          class="special"
          aria-label={hebrew ? "English letters" : "Hebrew letters"}
          onclick={() => (hebrew = !hebrew)}>{hebrew ? "ABC" : "אבג"}</button
        >
      {/if}
      {#each [...row] as key (key)}
        <button onclick={() => press(key)}>{key}</button>
      {/each}
      {#if i === 2}
        <button class="special" aria-label="Backspace" onclick={() => press("Backspace")}
          ><Delete size={21} /></button
        >
      {/if}
    </div>
  {/each}
</div>

<style>
  .keys {
    padding: 8px 5px max(10px, env(safe-area-inset-bottom));
    background: var(--wash);
    user-select: none;
    -webkit-touch-callout: none;
  }
  .row {
    display: flex;
    justify-content: center;
    gap: 4px;
  }
  .row + .row {
    margin-top: 6px;
  }
  button {
    font:
      700 clamp(18px, 5.6vw, 23px)/1 "Karla Variable",
      "Heebo Variable",
      sans-serif;
    flex: 1;
    max-width: 10%;
    height: clamp(40px, 6.2dvh, 54px);
    background: var(--white);
    border-radius: 7px;
    box-shadow: 0 2px #927e90;
    transition: none;
  }
  .special {
    font-size: 16px;
    background: var(--line);
    flex: 1.38;
    max-width: 15%;
  }
  button:active {
    background: var(--coral);
    box-shadow: none;
    transform: translateY(2px);
  }
  @media (max-height: 520px) {
    button {
      height: 32px;
    }
    .row + .row {
      margin-top: 3px;
    }
    .keys {
      padding: 4px;
    }
  }
</style>
