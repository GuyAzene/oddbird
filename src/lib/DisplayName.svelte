<script lang="ts">
  import { displayName, nameError } from "./displayName";

  let {
    value = $bindable(),
    focus = false,
    disabled = false,
  }: { value: string; focus?: boolean; disabled?: boolean } = $props();
  const hint = $props.id();
  let field: HTMLInputElement;
  let attempted = $state(false);
  const invalid = $derived((attempted || !!value) && !displayName(value));

  export function requestName() {
    attempted = true;
    field.focus();
    field.scrollIntoView({ block: "center" });
  }
</script>

<label>
  Display name
  <input
    bind:this={field}
    bind:value
    data-focus={focus ? "" : undefined}
    required
    {disabled}
    maxlength="32"
    dir="auto"
    autocomplete="nickname"
    autocorrect="off"
    spellcheck="false"
    aria-invalid={invalid}
    aria-describedby={invalid ? hint : undefined}
    onfocus={(event) => event.currentTarget.select()}
  />
</label>
{#if invalid}
  <p id={hint} role="alert">{value.trim() ? nameError : "Enter your display name."}</p>
{/if}

<style>
  p {
    color: var(--error);
    font-size: 14px;
    grid-column: 1 / -1;
  }
</style>
