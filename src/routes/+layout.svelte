<script lang="ts">
  import "../lib/style.css";
  let { children } = $props();
</script>

<svelte:head>
  <meta
    name="description"
    content="Turn a photo of a crossword or arrowword into a shared puzzle room for friends."
  />
  <meta name="theme-color" content="#fff7ea" />
</svelte:head>
{@render children()}
