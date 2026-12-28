<script lang="ts">
  import { ArrowRight, CopyPlus, MonitorSmartphone } from "@lucide/svelte";

  let { scan = false, signup }: { scan?: boolean; signup: () => void } = $props();
</script>

<button type="button" onclick={signup}>
  <span class="stamp">
    {#if scan}<CopyPlus size={20} />{:else}<MonitorSmartphone size={21} />{/if}
  </span>
  <span>
    {#if scan}
      Keep this scan for 14 days after the last edit and share blank copies with friends.
    {:else}
      Pick up this room on any device.
    {/if}
    <strong>Create an account <ArrowRight size={16} /></strong>
  </span>
</button>

<style>
  button {
    width: 100%;
    justify-content: flex-start;
    text-align: start;
    border-top: 1px solid var(--line);
    gap: 12px;
    padding: 14px 0 2px;
    line-height: 1.3;
    font-size: 15px;
  }
  .stamp {
    flex: none;
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    background: var(--gold);
    border: 1.5px solid var(--ink);
    border-radius: 50%;
    transform: rotate(-8deg);
  }
  strong {
    display: flex;
    align-items: center;
    gap: 5px;
    color: var(--action);
    margin-top: 3px;
  }
  button:hover strong {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
