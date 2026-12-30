<script lang="ts">
  import { tick } from "svelte";
  import { LoaderCircle, RotateCw, ZoomIn } from "@lucide/svelte";
  import {
    crossingClue,
    directions,
    gridFor,
    opposite,
    pictureAt,
    pictureKey,
    pictureLabel,
    step,
    symbols,
    type Picture,
    type Puzzle,
    type Direction,
  } from "./puzzle";
  import type { Player } from "./realtime";
  import { arrowHead, startsFor } from "./arrows";
  import { answerInput } from "./answer";
  import { displayClue, spokenClue } from "./blanks";
  import ClueText from "./ClueText.svelte";

  let {
    puzzle,
    letters,
    players,
    selected,
    clue,
    tentative,
    toggleTentative,
    select,
    write,
    cellSize,
    touchKeys,
    overview,
    openPicture,
    picturesFailed,
    onFocus,
  }: {
    puzzle: Puzzle;
    letters: Record<number, string>;
    players: Player[];
    selected: number;
    clue: number;
    tentative: ReadonlySet<number>;
    toggleTentative: () => void;
    select: (cell: number, clue: number) => void;
    write: (cell: number, value: string) => void;
    cellSize: number;
    touchKeys: boolean;
    overview: boolean;
    openPicture: (picture: Picture) => void;
    picturesFailed: boolean;
    onFocus: () => void;
  } = $props();

  const help = $props.id();
  const grid = $derived(gridFor(puzzle));
  const first = $derived(grid.words[0]?.[0] ?? grid.entries.findIndex((_, i) => grid.empty(i)));
  const across = $derived(puzzle.direction === "rtl" ? "left" : "right");
  const active = $derived(grid.words[clue] ?? []);
  const cursors = $derived.by(() => {
    const cells: Record<number, Player[]> = {};
    for (const person of players) {
      if (person.cell !== null) (cells[person.cell] ??= []).push(person);
    }
    return cells;
  });

  // Keep one input mounted during moves so the phone keyboard stays open.
  // The marker lets a software keyboard delete even on an empty square.
  const marker = "\u200b";
  let input: HTMLInputElement;
  let manualDown = $state(false);
  const manualDir = $derived(manualDown ? "down" : across);

  export function press(key: string) {
    if (key === "Backspace") erase(true);
    else typeText(key);
  }

  export function focusBoard() {
    onFocus();
    input.focus({ preventScroll: true });
    input.setSelectionRange(1, 1);
  }

  export function blurBoard() {
    input.blur();
  }

  function choose(cell: number, id: number) {
    if (!grid.empty(cell)) return;
    select(cell, id);
    focusBoard();
  }

  function vertical(dir: Direction) {
    return dir === "up" || dir === "down";
  }

  function wordAt(cell: number, axis?: Direction) {
    const words = grid.entries[cell]?.words ?? [];
    if (axis) {
      const match = words.find((id) => vertical(puzzle.clues[id].dir) === vertical(axis));
      if (match !== undefined) return match;
    }
    return words.includes(clue) ? clue : (words[0] ?? -1);
  }

  function clickCell(cell: number, target?: EventTarget | null) {
    // A shared start can have two tags. Tapping the letter still turns as usual.
    if (target instanceof HTMLElement && target.dataset.tag !== undefined) {
      choose(cell, Number(target.dataset.tag));
      return;
    }
    const words = grid.entries[cell].words;
    if (selected === cell && !words.length) manualDown = !manualDown;
    const turn = !overview && selected === cell ? crossingClue(words, clue) : undefined;
    choose(cell, turn ?? wordAt(cell));
  }

  function move(dir: Direction) {
    let next = step(puzzle, selected, dir);
    while (next >= 0 && !grid.empty(next)) next = step(puzzle, next, dir);
    if (next < 0) return;
    manualDown = vertical(dir);
    choose(next, wordAt(next, dir));
  }

  function neighbor(cell: number, id: number, reverse = false) {
    const dir = puzzle.clues[id]?.dir ?? manualDir;
    const next = step(puzzle, cell, reverse ? opposite[dir] : dir);
    // A bent arrow can start in the middle of an otherwise open row.
    return grid.empty(next) && (id < 0 || grid.words[id].includes(next)) ? next : -1;
  }

  function typeText(text: string) {
    const chars = answerInput(text);
    let cell = grid.empty(selected) ? selected : first;
    if (!chars.length || cell < 0) return;
    let id = wordAt(cell);
    for (const char of chars) {
      write(cell, char);
      const next = neighbor(cell, id);
      if (next < 0) break;
      cell = next;
      if (id < 0) id = wordAt(cell, manualDir);
    }
    choose(cell, id);
  }

  function erase(back: boolean) {
    if (!grid.empty(selected)) return;
    const previous = neighbor(selected, wordAt(selected), true);
    const cell = back && !letters[selected] && previous >= 0 ? previous : selected;
    write(cell, "");
    choose(cell, wordAt(cell));
  }

  function handleKey(event: KeyboardEvent) {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    const key = event.key;
    const arrow = directions.find((d) => key.toLowerCase() === "arrow" + d);
    if (arrow) {
      if (grid.empty(selected)) move(arrow);
      else choose(first, wordAt(first));
    } else if (key === "?") {
      if (!event.repeat) toggleTentative();
    } else if (key === "Backspace" || key === "Delete") {
      erase(key === "Backspace");
    } else if (key === "Enter" || key === " ") {
      if (grid.empty(selected)) clickCell(selected);
      else choose(first, wordAt(first));
    } else if (key === "Tab") {
      const next = clue + (event.shiftKey ? -1 : 1);
      if (!grid.words[next]?.length) return; // Tab past the grid to leave it.
      choose(grid.words[next][0], next);
    } else if (key === "Escape") {
      input.blur();
    } else return;
    event.preventDefault();
  }

  function readInput(nativeEvent?: Event) {
    const event = nativeEvent instanceof InputEvent ? nativeEvent : undefined;
    if (!input || event?.isComposing) return;
    const text = input.value.replaceAll(marker, "");
    input.value = marker;
    if (event?.inputType.startsWith("delete")) erase(event.inputType !== "deleteContentForward");
    else if (text === "?") toggleTentative();
    else if (text === " " && grid.empty(selected)) clickCell(selected);
    else typeText(text);
  }

  function label(cell: number) {
    if (cell < 0) return "Puzzle keyboard";
    const row = Math.floor(cell / puzzle.cols) + 1;
    const col = (cell % puzzle.cols) + 1;
    const who = cursors[cell]?.map((p) => p.name).join(", ");
    return [`Row ${row}, column ${col}`, letters[cell] || "empty", who].filter(Boolean).join(", ");
  }

  const starts = $derived(startsFor(puzzle, grid));
  const activePicture = $derived(pictureAt(puzzle, puzzle.clues[clue]?.cell ?? null));

  // Lay out the grid at one readable size. Scaling the result keeps line breaks
  // stable, even in Map, without remeasuring every definition on every pinch.
  const side = 64;

  // Measure the actual wrapped glyphs, including Hebrew, after fonts load
  // and after switching from print to type or editing a clue. Observe only
  // clue text so letter edits and highlights never trigger a new measurement.
  function fitClues(board: HTMLElement) {
    function fit() {
      if (!board.isConnected) return;
      let labels = Array.from(board.querySelectorAll<HTMLElement>(".definition > span"));
      for (let scale = 1; scale > 0.3 && labels.length; scale *= 0.92) {
        for (const label of labels) label.style.setProperty("--fit", String(scale));
        labels = labels.filter(
          (label) => label.offsetHeight > (label.parentElement?.clientHeight ?? 0) - 2,
        );
      }
    }
    const observer = new ResizeObserver(fit);
    const content = new MutationObserver(fit);
    for (const node of board.querySelectorAll(".definition"))
      content.observe(node, { childList: true, subtree: true, characterData: true });
    observer.observe(board);
    void document.fonts.ready.then(fit);
    return () => {
      observer.disconnect();
      content.disconnect();
    };
  }
</script>

<div
  class="frame"
  data-grid
  style:width={puzzle.cols * cellSize + "px"}
  style:height={puzzle.rows * cellSize + "px"}
  dir="ltr"
  role="group"
  aria-label={puzzle.title || "Puzzle"}
  style:--side={cellSize + "px"}
>
  <span id={help} hidden>
    Type or paste an answer. Use arrows to move, space to switch direction, and Tab to move between
    clues. Press ? to mark a word tentative or confirm it.
  </span>
  <input
    bind:this={input}
    tabindex={overview ? -1 : 0}
    aria-label={[
      label(selected),
      puzzle.clues[clue]?.dir,
      spokenClue(puzzle.clues[clue]?.text ?? ""),
      tentative.has(clue) && "Tentative",
    ]
      .filter(Boolean)
      .join(". ")}
    aria-describedby={help}
    style:left={Math.max(0, selected % puzzle.cols) * cellSize + "px"}
    style:top={Math.max(0, Math.floor(selected / puzzle.cols)) * cellSize + "px"}
    value={marker}
    dir={puzzle.direction}
    inputmode={touchKeys ? "none" : "text"}
    autocomplete="off"
    autocapitalize="characters"
    autocorrect="off"
    spellcheck="false"
    enterkeyhint="next"
    onfocus={() => {
      void tick().then(() => {
        if (!grid.empty(selected) && first >= 0) select(first, wordAt(first));
      });
    }}
    onkeydown={handleKey}
    oninput={readInput}
    oncompositionend={() => queueMicrotask(() => readInput())}
    onpaste={(event) => {
      if (!event.clipboardData) return;
      event.preventDefault();
      typeText(event.clipboardData.getData("text"));
    }}
  />
  <div
    class="board"
    style:--cols={puzzle.cols}
    style:--side={side + "px"}
    style:transform={`scale(${cellSize / side})`}
    {@attach fitClues}
  >
    {#each grid.entries as entry, cell (cell)}
      {#if entry.blocked}
        {const picture = $derived(pictureAt(puzzle, cell))}
        {#if !picture}
          <div class="square blocked"></div>
        {:else if picture.cell === cell}
          {const image = $derived(puzzle.sources?.[pictureKey(picture)])}
          {const title = $derived(pictureLabel(puzzle, picture))}
          <button
            type="button"
            class={["square picture", { current: !overview && activePicture === picture }]}
            style:grid-column={"span " + picture.cols}
            style:grid-row={"span " + picture.rows}
            {title}
            aria-label={(picturesFailed && !image ? "Retry " : "Enlarge ") + title}
            aria-busy={!image && !picturesFailed}
            onclick={() => openPicture(picture)}
          >
            {#if image}
              <img src={image} alt="" draggable="false" />
              {#if !overview}<span class="magnify"><ZoomIn size={16} /></span>{/if}
            {:else if picturesFailed}
              <RotateCw size={24} /> Retry
            {:else}
              <LoaderCircle class="spin" size={24} />
            {/if}
          </button>
        {/if}
      {:else if entry.clues.length}
        <div class={["square clues", { scanned: puzzle.sources?.[cell] }]}>
          {#if puzzle.sources?.[cell]}
            <img src={puzzle.sources[cell]} alt="" draggable="false" />
          {/if}
          {#each entry.clues as id (id)}
            <button
              type="button"
              tabindex="-1"
              class={[
                "definition",
                { guess: tentative.has(id), current: !overview && clue === id },
              ]}
              data-clue={id}
              title={displayClue(puzzle.clues[id].text)}
              aria-label={`${tentative.has(id) ? "Tentative " : ""}${symbols[puzzle.clues[id].dir]} ${spokenClue(puzzle.clues[id].text) || "Clue"}`}
              onclick={() => choose(puzzle.clues[id].start, id)}
            >
              {#if !puzzle.sources?.[cell]}
                <span dir="auto"><ClueText text={puzzle.clues[id].text || "?"} /></span>
              {/if}
            </button>
          {/each}
        </div>
      {:else}
        <button
          class={[
            "square letter",
            {
              word: !overview && active.includes(cell),
              chosen: !overview && selected === cell,
            },
          ]}
          type="button"
          tabindex="-1"
          data-cell={cell}
          aria-label={[
            label(cell),
            ...starts[cell]
              .filter(({ id }) => tentative.has(id))
              .map(({ id }) => "Tentative " + puzzle.clues[id].dir),
          ]
            .filter(Boolean)
            .join(". ")}
          aria-pressed={!overview && selected === cell}
          onclick={(event) => clickCell(cell, event.target)}
        >
          {#if starts[cell][0]?.number !== undefined}
            <span class="number" dir={puzzle.direction}>{starts[cell][0].number}</span>
          {/if}
          {#each starts[cell] as { id, arrow } (id)}
            {#if arrow}
              <svg viewBox="0 0 100 100" aria-hidden="true">
                <g transform={arrow.origin}>
                  {#if arrow.tag && tentative.has(id)}
                    <path d="M8 -8 L21 0 L8 8Z" transform={arrow.head} fill="currentColor" />
                  {:else}
                    <path d={arrow.path} stroke="currentColor" stroke-width="2.6" fill="none" />
                    <path d={arrowHead} transform={arrow.head} fill="currentColor" />
                  {/if}
                </g>
              </svg>
              {#if tentative.has(id)}
                <!-- A picture has no individual clue box to tint. Keep a bent
                     arrow visible and mark the corner closest to its tip. -->
                {#if arrow.tag || pictureAt(puzzle, puzzle.clues[id].cell)}
                  <span
                    class="arrow-tag"
                    data-tag={id}
                    aria-hidden="true"
                    style:left={(arrow.tag?.x ?? (arrow.x + arrow.tipX < 50 ? 16 : 84)) + "%"}
                    style:top={(arrow.tag?.y ?? (arrow.y + arrow.tipY < 50 ? 16 : 84)) + "%"}
                    >?</span
                  >
                {/if}
              {/if}
            {:else if tentative.has(id)}
              <span
                class={[
                  "number-tag",
                  { vertical: vertical(puzzle.clues[id].dir), rtl: puzzle.direction === "rtl" },
                ]}
                data-tag={id}
                aria-hidden="true">{symbols[puzzle.clues[id].dir]}?</span
              >
            {/if}
          {/each}
          {#if !overview && selected === cell && !entry.words.length}
            <span class="manual">{symbols[manualDir]}</span>
          {/if}
          {letters[cell] ?? ""}
          {#each cursors[cell] ?? [] as person, i (person.id)}
            <span
              class="cursor"
              style:--color={`var(--player-${person.color})`}
              style:--depth={i}
              title={person.name}
            ></span>
          {/each}
        </button>
      {/if}
    {/each}
  </div>
</div>

<style>
  .frame {
    position: relative;
    overflow: clip;
    outline: 2px solid var(--ink);
    background: var(--white);
    user-select: none;
    -webkit-user-select: none;
  }
  .board {
    --rule: 1px solid #55475b;
    transform-origin: top left;
    display: grid;
    grid-template-columns: repeat(var(--cols), var(--side));
    grid-auto-rows: var(--side);
    width: fit-content;
    color: var(--ink);
  }
  input {
    position: absolute;
    width: var(--side);
    height: var(--side);
    opacity: 0;
    pointer-events: none;
    font-size: 16px;
    scroll-margin: 8px;
  }
  button {
    appearance: none;
    color: inherit;
    background: none;
    border: 0;
    border-radius: 0;
    margin: 0;
    padding: 0;
    font: inherit;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    touch-action: pan-x pan-y;
  }
  /* The global press animation moves a cell inside the scaled grid, which
     can leave parts of the board unpainted in Chromium. Keep cells fixed. */
  .board button:active {
    transform: none;
  }
  .square {
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    box-sizing: border-box;
    border-right: var(--rule);
    border-bottom: var(--rule);
  }
  .blocked {
    background: var(--ink);
  }
  .picture {
    position: relative;
    background: var(--wash);
    cursor: zoom-in;
    font-weight: 700;
    outline-offset: -3px;
  }
  .picture.current {
    outline: 4px solid var(--coral);
    outline-offset: -4px;
  }
  .picture img {
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .magnify {
    position: absolute;
    bottom: 5px;
    right: 5px;
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: var(--white);
    border: 1.5px solid var(--ink);
  }
  .clues {
    position: relative;
    display: grid;
    grid-auto-rows: 1fr;
    background: var(--clue);
  }
  .clues img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .definition {
    position: relative;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
    padding: 0 1px;
    display: flex;
    align-items: center;
  }
  .definition + .definition {
    border-top: var(--rule);
  }
  .definition > span {
    width: 100%;
    font-size: calc(var(--side) * 0.23 * var(--fit, 1));
    line-height: 1.08;
    font-weight: 600;
    text-wrap: balance;
    overflow-wrap: anywhere;
    text-align: center;
  }
  .definition.current {
    background: var(--coral);
  }
  .scanned .definition {
    border: 0;
  }
  .scanned .definition.current {
    background: #ff977438;
    box-shadow: inset 0 0 0 2px var(--action);
  }
  .definition.guess {
    background: var(--gold);
  }
  .scanned .definition.guess {
    background: #ffd35d66;
    box-shadow: inset 0 0 0 2px var(--ink);
  }
  .definition.guess.current {
    box-shadow: inset 0 0 0 2px var(--action);
  }
  .letter {
    position: relative;
    display: grid;
    place-items: center;
    font-weight: 650;
    font-size: calc(var(--side) * 0.51);
    line-height: 1;
  }
  .letter.word {
    background: var(--word);
  }
  .letter.chosen {
    background: var(--coral);
    box-shadow: inset 0 0 0 2px var(--ink);
  }
  .arrow-tag,
  .number-tag {
    position: absolute;
    z-index: 1;
    display: grid;
    place-items: center;
    background: var(--gold);
    border: 1.5px solid var(--ink);
    font: 800 16px/1 var(--display);
  }
  .arrow-tag {
    width: 16.5px;
    height: 16.5px;
    transform: translate(-50%, -50%);
    border-radius: 50%;
  }
  .number-tag {
    top: 2px;
    right: 2px;
    border-radius: 5px;
    padding: 0 2px;
    height: 16px;
    font-size: 14px;
  }
  .number-tag.rtl,
  .number-tag.vertical {
    right: auto;
    left: 2px;
  }
  .number-tag.vertical {
    top: auto;
    bottom: 2px;
  }
  .frame:focus-within .chosen {
    box-shadow: inset 0 0 0 2px var(--action);
  }
  @media (hover: hover) {
    .letter:not(.chosen):hover,
    .definition:hover {
      box-shadow: inset 0 0 0 2px var(--action);
    }
  }
  svg,
  .cursor {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .number,
  .manual {
    position: absolute;
    top: 5%;
    inset-inline-start: 7%;
    font-size: calc(var(--side) * 0.2);
    font-weight: 700;
  }
  .cursor {
    box-sizing: border-box;
    inset: calc(var(--depth) * 2px);
    width: auto;
    height: auto;
    border: 2px solid var(--color);
  }
  .cursor::after {
    content: "";
    position: absolute;
    right: -1px;
    bottom: -1px;
    width: calc(var(--side) * 0.14);
    aspect-ratio: 1;
    border-radius: 50%;
    background: var(--color);
  }
</style>
