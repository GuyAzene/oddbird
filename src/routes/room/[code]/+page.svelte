<script lang="ts">
  import { beforeNavigate, goto } from "$app/navigation";
  import { page } from "$app/state";
  import { PUBLIC_CONVEX_URL } from "$app/env/public";
  import { onMount, tick, untrack } from "svelte";
  import {
    ChevronLeft,
    ChevronRight,
    Copy,
    Check,
    Share2,
    Minus,
    Plus,
    Scan,
    UsersRound,
    List,
    LoaderCircle,
    Image,
    Type,
    X,
    Keyboard,
    ArrowLeft,
    CircleHelp,
    Delete,
    Download,
    Pencil,
  } from "@lucide/svelte";
  import { auth, accountClient, type Account } from "../../../lib/auth";
  import AccountDialog from "../../../lib/Account.svelte";
  import DisplayName from "../../../lib/DisplayName.svelte";
  import { displayName } from "../../../lib/displayName";
  import SignupPrompt from "../../../lib/SignupPrompt.svelte";
  import { api } from "../../../../convex/_generated/api";
  import PuzzleShare from "../../../lib/PuzzleShare.svelte";
  import EditPuzzle from "../../../lib/EditPuzzle.svelte";
  import Brand from "../../../lib/Brand.svelte";
  import Dialog from "../../../lib/Dialog.svelte";
  import { fitViewport } from "../../../lib/viewport";
  import { pinchZoom } from "../../../lib/pinch";
  import { boardSizes } from "../../../lib/zoom";
  import { puzzleImage } from "../../../lib/export";
  import { MediaQuery } from "svelte/reactivity";
  import { hasNewspaperCredit } from "../../../lib/sources";
  import ClueText from "../../../lib/ClueText.svelte";
  import Keys from "../../../lib/Keyboard.svelte";
  import PlayBoard from "../../../lib/PlayBoard.svelte";
  import {
    crossingClue,
    gridFor,
    pictureAt,
    pictureCells,
    pictureKey,
    pictureLabel,
    symbols,
    type Picture,
    type Puzzle,
  } from "../../../lib/puzzle";
  import { connectRoom, type Session, type Room } from "../../../lib/realtime";
  import {
    activateProfile,
    name,
    saveName,
    remember,
    getRecent,
    saveRecent,
  } from "../../../lib/profile";

  let code = $derived(page.params.code!.toUpperCase());
  let room = $state.raw<Room | null>(null);
  let session = $state.raw<Session>();
  let board = $state<PlayBoard>();
  let user = $state("");
  let error = $state("");
  let presenceError = $state("");
  let joining = $state(false);
  let account = $state.raw<Account>();
  let canShare = $state(false);
  let modal = $state<
    | "edit"
    | "share"
    | "invite"
    | "name"
    | "signup"
    | "source"
    | "players"
    | "keyboard"
    | "help"
    | null
  >(null);
  let copied = $state("");
  let failed = $state(false);
  let copyTimer: ReturnType<typeof setTimeout>;
  let sourceZoom = $state(1);
  let native = $state(false);
  let tucked = $state(false);
  let hebrew = $state(false);
  let overview = $state(false);
  let exporting = $state(false);
  const byline = "ירון רחמים ואורי בן־דור · הארץ";
  let zoom = $state<number>();
  let mapZoom = $state(1);
  const clueFilters = ["All", "Open", "Tentative"] as const;
  let clueFilter = $state<(typeof clueFilters)[number]>("All");
  let play = $state<HTMLElement>();
  let pattern = $state<HTMLElement>();
  const phone = new MediaQuery("(max-width:760px)");
  const touchKeys = $derived(phone.current && !native);
  let selected = $state(-1),
    clue = $state(-1);
  let height = $state(0),
    width = $state(0),
    showing = $state(false);
  let list = $state<HTMLDivElement>();
  const puzzle = $derived(room?.puzzle);
  let showPrint = $state(false);
  let loadingPrint = $state(false);
  let photos = $state.raw<Record<string, string>>({});
  let sourceFailed = $state(false);
  let picturesFailed = $state(false);
  let expandedPicture = $state.raw<Picture>();
  let visibility = $state<DocumentVisibilityState>();
  const thumbnailFits = new MediaQuery("(min-height: 520px)");
  const photoKeys = $derived(session?.photoKeys ?? []);
  const pictureKeys = $derived(puzzle?.pictures?.map(pictureKey) ?? []);
  const crops = $derived(
    puzzle?.kind === "arrowword" ? photoKeys.filter((key) => /^\d+$/.test(key)) : [],
  );
  // Pictures are part of the grid even in Type mode. Only clue text changes
  // when the player toggles Print.
  const displayPuzzle = $derived.by(() => {
    if (!puzzle) return;
    let sources: Puzzle["sources"];
    if (showPrint) sources = photos;
    else if (pictureKeys.length) {
      sources = {};
      for (const key of pictureKeys) if (photos[key]) sources[key] = photos[key];
    }
    return { ...puzzle, sources };
  });
  let credited = $state(false);
  const grid = $derived(puzzle ? gridFor(puzzle) : null);
  const filled = $derived(Object.keys(room?.letters ?? {}).length);
  const progress = $derived(grid?.total ? Math.floor((filled * 100) / grid.total) : 0);
  const active = $derived(puzzle?.clues[clue]);
  const activePicture = $derived(puzzle && pictureAt(puzzle, active?.cell ?? null));
  const sourceKey = $derived.by(() => {
    if (activePicture) return pictureKey(activePicture);
    const cell = active?.cell;
    if (cell != null && crops.includes(String(cell))) return String(cell);
    return photoKeys.includes("page") ? "page" : null;
  });
  const hasThumbnail = $derived(!!sourceKey && sourceKey !== "page");
  const source = $derived(sourceKey ? photos[sourceKey] : undefined);
  const previewKey = $derived(expandedPicture ? pictureKey(expandedPicture) : sourceKey);
  const preview = $derived(previewKey ? photos[previewKey] : undefined);
  const pictureClues = $derived(
    expandedPicture && puzzle && grid
      ? pictureCells(expandedPicture, puzzle.cols).flatMap((cell) => grid.entries[cell].clues)
      : [],
  );
  const path = $derived(grid?.words[clue] ?? []);
  const tentative = $derived(new Set(room?.tentative));
  const marked = $derived(tentative.has(clue));
  const crossing = $derived.by(() => {
    const id = crossingClue(grid?.entries[selected]?.words ?? [], clue);
    if (id === undefined || !puzzle) return;
    const { number = id + 1, dir } = puzzle.clues[id];
    const guess = tentative.has(id);
    return {
      id,
      number,
      dir,
      guess,
      label: `Switch to ${number} ${dir}${guess ? ", tentative" : ""}`,
    };
  });
  const done = $derived(
    grid?.words.map((word, i) => !tentative.has(i) && word.every((pos) => room?.letters[pos])) ??
      [],
  );
  const { fitted, normal, defaultZoom } = $derived(
    boardSizes(puzzle, width, height, phone.current),
  );
  const minSize = $derived(overview ? fitted : Math.min(normal * 0.46, fitted));
  const maxSize = $derived(overview ? Math.max(120, fitted * 2) : 120);
  const cellSize = $derived(
    clampSize(overview ? fitted * mapZoom : normal * (zoom ?? defaultZoom)),
  );
  let stopped = false;
  let leaving = false;
  beforeNavigate(() => {
    leaving = true;
  });
  let url = $state("");
  onMount(() => {
    url = location.origin + location.pathname;
    void initialize();
    return () => {
      stopped = true;
      clearTimeout(copyTimer);
      session?.close();
    };
  });
  async function initialize() {
    modal = null;
    error = "";
    const current = await auth.getSession().catch(() => null);
    if (stopped) return;
    if (!current || current.error) {
      error = "Couldn’t check your session. Please try again.";
      return;
    }
    account = current.data?.user;
    activateProfile(account?.id);
    user = name(account);
    if (user) void join();
    else modal = "name";
  }
  async function invite() {
    copied = "";
    failed = false;
    modal = "invite";
    if (!account || canShare) return;
    try {
      const client = await accountClient(account.id);
      canShare = await client.query(api.library.canShare, { code });
    } catch {
      /* Room invites work independently of account sign-in. */
    }
  }
  async function join() {
    const chosen = displayName(user);
    if (joining || !chosen) return;
    joining = true;
    error = "";
    presenceError = "";
    modal = null;
    user = chosen;
    saveName(user, account?.id);
    try {
      if (!PUBLIC_CONVEX_URL)
        throw new Error("This site needs a Convex connection to join a room.");
      // Share the first authenticated join with the bookmark write only.
      // Each subsequent reconnect requests a fresh short-lived token.
      const id = account?.id;
      let firstClient: ReturnType<typeof accountClient> | undefined;
      const authorize = id
        ? (signal: AbortSignal) => {
            const client = accountClient(id, signal);
            if (!room) firstClient = client;
            return client;
          }
        : undefined;
      const next = await connectRoom(
        PUBLIC_CONVEX_URL,
        code,
        user,
        (data) => {
          if (stopped) return;
          const first = !room;
          const previousProgress = progress;
          const previousTitle = room?.puzzle.title;
          room = data;
          if (first) {
            photos = data.puzzle.sources ?? {};
            void hasNewspaperCredit(data.puzzle).then((matches) => {
              if (!stopped) credited = matches;
            });
            hebrew = data.puzzle.direction === "rtl";
            const firstClue = data.puzzle.clues[0];
            if (firstClue) select(firstClue.start, 0);
            void tick().then(() => {
              if (!phone.current) board?.focusBoard();
            });
          }
          // Cursor updates should never serialize a guest's entire history.
          if (
            !first &&
            (id || (previousProgress === progress && previousTitle === data.puzzle.title))
          )
            return;
          const visit = { title: data.puzzle.title, code, progress };
          if (!id) remember(visit);
          else if (first) {
            // Keep a pending shortcut across a quick Back or reload. If home has
            // already started loading, let its idempotent import refresh the list.
            remember(visit, id);
            const joined = firstClient ?? accountClient(id);
            firstClient = undefined;
            void joined
              .then((client) => client.mutation(api.library.remember, { code: visit.code }))
              .then((uploader) => {
                if (stopped || leaving || !room) return;
                canShare = uploader;
                saveRecent(
                  getRecent(id).filter((r) => r.code !== visit.code),
                  id,
                );
              })
              .catch(() => {
                /* Home retries the pending visit. */
              });
          }
        },
        (e) => (error = e),
        () => {
          if (stopped) return;
          room = null;
          session = undefined;
          photos = {};
          showPrint = false;
          loadingPrint = false;
          picturesFailed = false;
          expandedPicture = undefined;
          modal = null;
          error = "This room expired or its owner removed it.";
        },
        authorize,
        (message) => (presenceError = message),
      );
      if (stopped) next.close();
      else {
        session = next;
        if (selected >= 0) session.cursor(selected);
      }
    } catch (e) {
      error = (e as Error).message;
    } finally {
      joining = false;
    }
  }
  function select(cell: number, id: number) {
    selected = cell;
    clue = id;
    session?.cursor(cell);
    void tick().then(() => reveal());
  }

  // Fit the whole selected run, including the printed clue, whenever possible.
  // Long answers pan only when the cursor approaches an edge.
  function reveal() {
    if (!play || !puzzle || selected < 0) return;
    const cols = puzzle.cols;
    const cells = activePicture
      ? [...pictureCells(activePicture, cols), ...path]
      : active?.cell != null
        ? [active.cell, ...path]
        : path.length
          ? path
          : [selected];
    function target(length: number, offset: number, axis: (i: number) => number) {
      const coords = cells.map(axis);
      const lo = Math.min(...coords) * cellSize;
      const hi = (1 + Math.max(...coords)) * cellSize + 16;
      if (hi - lo <= length) return Math.max(hi - length, Math.min(offset, lo));
      const cursor = axis(selected) * cellSize + 8;
      if (cursor >= offset + 6 && cursor + cellSize <= offset + length - 6) return offset;
      return cursor - (length - cellSize) / 2;
    }
    if (!overview) {
      play.scrollLeft = target(play.clientWidth, play.scrollLeft, (i) => i % cols);
      play.scrollTop = target(play.clientHeight, play.scrollTop, (i) => Math.floor(i / cols));
    }
    const slot = pattern?.querySelector<HTMLElement>(".here");
    if (slot && pattern)
      pattern.scrollLeft +=
        slot.getBoundingClientRect().left -
        pattern.getBoundingClientRect().left -
        (pattern.clientWidth - slot.offsetWidth) / 2;
    const item = list?.querySelector<HTMLButtonElement>('[data-entry="' + clue + '"]');
    if (
      item &&
      list &&
      (item.offsetTop < list.scrollTop ||
        item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
    )
      list.scrollTop = item.offsetTop - list.clientHeight / 2;
  }
  function track(node: HTMLElement) {
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    const detach = pinchZoom(
      node,
      () => cellSize,
      (size) => {
        setSize(size);
        return tick();
      },
    );
    return () => {
      observer.disconnect();
      detach();
    };
  }
  function wake() {
    tucked = false;
    overview = false;
    showing = false;
    void tick().then(() => reveal());
  }
  function jumpTo(cell: number | null) {
    if (cell === null || !grid?.empty(cell)) return;
    modal = null;
    select(cell, grid.entries[cell].words[0] ?? -1);
    focusSelection();
  }

  function focusSelection() {
    showing = false;
    void tick().then(() => board?.focusBoard());
  }
  function pick(index: number, cell?: number) {
    if (!puzzle?.clues.length) return;
    const id = (index + puzzle.clues.length) % puzzle.clues.length;
    select(cell ?? puzzle.clues[id].start, id);
    focusSelection();
  }
  function turn() {
    if (!crossing) return;
    select(selected, crossing.id);
    if (!tucked) board?.focusBoard();
  }
  function clampSize(pixels: number) {
    return Math.min(maxSize, Math.max(minSize, pixels));
  }
  function setSize(pixels: number) {
    if (overview) mapZoom = clampSize(pixels) / fitted;
    else zoom = clampSize(pixels) / normal;
  }
  function scale(delta: number) {
    showing = false;
    if (delta) setSize(cellSize + delta * normal);
    else if (overview) mapZoom = 1;
    else zoom = undefined;
    if (!phone.current && !overview) board?.focusBoard();
    void tick().then(() => reveal());
  }
  function toggleMap() {
    showing = false;
    mapZoom = 1;
    overview = !overview;
    if (overview) board?.blurBoard();
    else if (!phone.current) board?.focusBoard();
    void tick().then(() => reveal());
  }

  // Keep photos local to this visit. Realtime updates carry the original preview only.
  async function readPhotos(current: Session, keys: string[]) {
    const loaded = await current.loadPhotos(keys);
    if (stopped || current !== session) return;
    photos = { ...photos, ...loaded };
    if (keys.some((key) => !photos[key])) throw new Error("Missing print");
  }

  // One request per visible visit. Other print downloads may populate photos
  // while this is in flight, and must not trigger another request or a retry loop.
  function preparePictures() {
    const current = session;
    if (!current || !pictureKeys.length || visibility !== "visible") return;
    const missing = pictureKeys.filter((key) => !untrack(() => photos[key]));
    if (!missing.length) return;
    picturesFailed = false;
    void readPhotos(current, missing).catch(() => {
      if (current === session) picturesFailed = true;
    });
  }

  function prepareThumbnail() {
    const current = session;
    const key = sourceKey;
    if (!current || !key || activePicture || !hasThumbnail || source || loadingPrint) return;
    if (visibility !== "visible" || !thumbnailFits.current || overview || modal) return;
    if (showing && phone.current) return;
    // Let fast navigation settle. A missed preview can be retried by tapping the icon.
    const timer = setTimeout(() => {
      void readPhotos(current, [key]).catch(() => {});
    }, 120);
    return () => clearTimeout(timer);
  }

  async function openSource(picture?: Picture) {
    const current = session;
    const key = picture ? pictureKey(picture) : sourceKey;
    if (!current || !key) return;
    expandedPicture = picture;
    sourceZoom = 1;
    sourceFailed = false;
    modal = "source";
    if (photos[key]) return;
    try {
      await readPhotos(current, [key]);
    } catch {
      if (current === session && key === previewKey) sourceFailed = true;
    }
  }

  async function togglePrint() {
    const current = session;
    if (!current || loadingPrint) return;
    showing = false;
    if (!phone.current && !overview) board?.focusBoard();
    if (showPrint) {
      showPrint = false;
      return;
    }
    const missing = crops.filter((key) => !photos[key]);
    const failure = "Couldn’t load the printed clues. Select Print to try again.";
    if (error === failure) error = "";
    loadingPrint = true;
    try {
      if (missing.length) await readPhotos(current, missing);
      // Switch the board and export together, once every printed clue is ready.
      if (current === session) showPrint = true;
    } catch {
      if (current === session) error = failure;
    } finally {
      if (current === session) loadingPrint = false;
    }
  }

  async function saveImage() {
    const current = session;
    if (!displayPuzzle || !room || !current || exporting || loadingPrint) return;
    exporting = true;
    error = "";
    const title = displayPuzzle.title;
    try {
      const missing = pictureKeys.filter((key) => !photos[key]);
      if (missing.length) await readPhotos(current, missing);
      if (current !== session || stopped) return;
      const png = await puzzleImage(displayPuzzle, room.letters, credited ? byline : undefined);
      const filename = (title.replace(/[\\/:*?"<>|]/g, "-").trim() || "Oddbird") + ".png";
      const file = new File([png], filename, { type: "image/png" });
      // On touch devices the system sheet can save to Photos or Files.
      if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (e) {
          if ((e as Error).name === "AbortError") return;
          // A slow render may outlive Safari's activation window. Download below.
        }
      }
      const link = document.createElement("a");
      link.download = filename;
      link.href = URL.createObjectURL(png);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch {
      error = "Couldn’t save the puzzle image. Please try again.";
    } finally {
      exporting = false;
    }
  }
  function useKeyboard(system: boolean) {
    native = system;
    modal = null;
    void tick().then(() => board?.focusBoard());
  }
  function toggleTentative() {
    if (!session || !active || overview) return;
    error = "";
    if (!tucked) board?.focusBoard();
    void session.setTentative(clue, !marked).catch((e) => (error = e.message));
  }
  function write(cell: number, value: string) {
    error = "";
    void session?.write(cell, value).catch((e) => (error = e.message));
  }
  async function copy(value: string) {
    failed = false;
    try {
      await navigator.clipboard.writeText(value);
      copied = value;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copied = ""), 2000);
    } catch {
      failed = true;
    }
  }
  async function share() {
    try {
      await navigator.share({ title: puzzle?.title, url });
    } catch (e) {
      if ((e as Error).name !== "AbortError") failed = true;
    }
  }
</script>

<svelte:head><title>{puzzle?.title ?? "Join a room"} · Oddbird</title></svelte:head>
<svelte:document bind:visibilityState={visibility} />
<div class="workspace" {@attach fitViewport}>
  <header class="spread" data-sveltekit-preload-data="false">
    <div class="line title">
      <div class="big"><Brand /></div>
      {#if room}
        <a href="/" class="home" aria-label="Back to Oddbird"
          ><ArrowLeft size={19} /><img width="35" height="35" alt="" src="/mark.svg" /></a
        >
        <div class="name">
          <div class="line puzzle-name">
            <h1 dir="auto">{room.puzzle.title}</h1>
            {#if canShare && account && session}
              <button
                class="icon"
                aria-label="Edit puzzle"
                title="Edit puzzle"
                onclick={() => (modal = "edit")}
              >
                <Pencil size={16} />
              </button>
            {/if}
          </div>
          {#if grid?.total && filled === grid.total && tentative.size}
            <span>{tentative.size} tentative {tentative.size === 1 ? "word" : "words"}</span>
          {:else if grid?.total && filled === grid.total && !overview}
            <button class="complete" onclick={toggleMap}
              >View &amp; save <ChevronRight size={14} /></button
            >
          {:else}
            <span
              >{filled} / {grid?.total} filled{#if credited}<bdi class="byline" dir="rtl"
                  >{byline}</bdi
                >{/if}</span
            >
          {/if}
        </div>
      {/if}
    </div>
    {#if room}
      <div class="line visitors">
        <button
          class="people"
          aria-label="Players in room"
          title="Players in room"
          onclick={() => (modal = "players")}
        >
          {#each room.players.slice(0, phone.current ? 2 : 4) as player (player.id)}
            <span
              class="face"
              style:background={"var(--player-" + player.color + ")"}
              title={player.name}>{Array.from(player.name)[0].toUpperCase()}</span
            >
          {/each}
          {#if room.players.length > (phone.current ? 2 : 4)}+{room.players.length -
              (phone.current ? 2 : 4)}{/if}
        </button>
        <button class="subtle big" title="Copy room code" onclick={() => copy(code)}
          >{code}
          {#if copied === code}<Check size={17} />{:else}<Copy size={16} />{/if}</button
        >
        <button class="btn small" onclick={invite}><Share2 size={17} />Invite</button>
      </div>
    {:else}
      <a href="/">Home</a>
    {/if}
  </header>

  {#if !room || !puzzle || !grid || !displayPuzzle}
    <div class="center">
      {#if error}
        <div class="sheet stack message">
          <h2>Couldn’t open this room</h2>
          <p role="alert">{error}</p>
          <button class="btn" onclick={initialize}>Try again</button>
          <a href="/">Back to Oddbird</a>
        </div>
      {:else if !modal}<span class="line"><LoaderCircle class="spin" />Opening {code}…</span>{/if}
    </div>
  {:else}
    {#if error || presenceError || (failed && modal !== "invite")}
      <div class="error spread" role="alert">
        {error || presenceError || "Open Invite and select the link to copy it."}<button
          class="icon"
          aria-label="Dismiss"
          onclick={() => {
            error = "";
            presenceError = "";
            failed = false;
          }}><X size={18} /></button
        >
      </div>
    {/if}
    <main class={{ showing, overview }}>
      <div class="desk">
        <div class="tools spread">
          <div class="line scales">
            <button
              class="icon"
              aria-label="Zoom out"
              disabled={cellSize <= minSize + 0.01}
              onclick={() => scale(-0.12)}><Minus size={19} /></button
            >
            <button
              class="subtle reset"
              title={overview ? "Fit puzzle" : "Reset zoom"}
              aria-label={overview ? "Fit puzzle" : "Reset zoom"}
              onclick={() => scale(0)}
              >{overview ? "Fit" : Math.round((cellSize * 100) / normal) + "%"}</button
            >
            <button
              class="icon"
              aria-label="Zoom in"
              disabled={cellSize >= maxSize - 0.01}
              onclick={() => scale(0.12)}><Plus size={20} /></button
            >
            <button
              class="subtle map"
              title={overview ? "Back to play" : "Whole grid"}
              aria-label={overview ? "Back to play" : "Whole grid"}
              onclick={toggleMap}
              >{#if overview}<Pencil size={17} /> Play{:else}<Scan size={19} /><span>Map</span
                >{/if}</button
            >
          </div>
          {#if crossing && !overview && !(phone.current && showing)}
            <button
              class="turn"
              aria-label={crossing.label}
              title={crossing.label}
              onpointerdown={(event) => event.preventDefault()}
              onclick={turn}
            >
              <span>Switch</span><span>to</span>
              <b>{symbols[crossing.dir]} {crossing.number}</b>
              {#if crossing.guess}<b class="question" aria-hidden="true">?</b>{/if}
            </button>
          {/if}
          <div class="line controls">
            {#if crops.length}
              <button
                class="subtle print"
                aria-pressed={showPrint}
                aria-busy={loadingPrint}
                disabled={loadingPrint}
                aria-label={showPrint ? "Show typed clues" : "Show printed clues"}
                title={showPrint ? "Show typed clues" : "Show printed clues"}
                onclick={togglePrint}
              >
                {#if loadingPrint}<LoaderCircle class="spin" size={17} />
                {:else if showPrint}<Type size={18} />{:else}<Image size={17} />{/if}
                <span>{showPrint ? "Type" : "Print"}</span>
              </button>
            {/if}
            <button class="icon big" aria-label="Playing tips" onclick={() => (modal = "help")}
              ><CircleHelp size={20} /></button
            >
            {#if !overview}<button
                class="subtle smallonly"
                aria-pressed={showing}
                aria-label={showing ? "Grid" : "Clues"}
                onclick={() => {
                  showing = !showing;
                  void tick().then(() => reveal());
                }}
                >{#if showing}<X size={18} />{:else}<List size={18} />{/if}
                <span>{showing ? "Grid" : "Clues"}</span></button
              >{/if}
          </div>
        </div>
        <section
          class="play"
          bind:this={play}
          bind:clientWidth={width}
          bind:clientHeight={height}
          aria-label="Puzzle"
          {@attach track}
          {@attach preparePictures}
        >
          <div class="canvas">
            <PlayBoard
              bind:this={board}
              puzzle={displayPuzzle}
              letters={room.letters}
              players={overview ? [] : room.players.filter((p) => p.id !== session?.id)}
              {selected}
              {clue}
              {tentative}
              {toggleTentative}
              {select}
              {write}
              {cellSize}
              {overview}
              {touchKeys}
              openPicture={openSource}
              {picturesFailed}
              onFocus={wake}
            />
          </div>
        </section>
        {#if overview}
          <div class="map-actions">
            <p>Tap a square to play.</p>
            <button class="btn small" disabled={exporting || loadingPrint} onclick={saveImage}>
              {#if exporting}<LoaderCircle class="spin" size={18} /> Saving…{:else}<Download
                  size={18}
                /> Save image{/if}
            </button>
          </div>
        {/if}
      </div>
      <aside>
        <div class={["current", { "with-crop": hasThumbnail }]}>
          <div class="spread">
            <span class="which"
              >{#if active}<b>{symbols[active.dir]} {active.number ?? clue + 1}</b>
                <span>· {path.length} <span>{path.length === 1 ? "letter" : "letters"}</span></span
                >{:else}Pick a clue{/if}</span
            >
            <div class="line">
              {#if active}
                <button
                  class="tentative-toggle"
                  aria-label={marked ? "Tentative word" : "Mark guess"}
                  aria-keyshortcuts="?"
                  aria-pressed={marked}
                  title={marked ? "Remove the guess flag (?)" : "Mark this word as a guess (?)"}
                  onpointerdown={(event) => event.preventDefault()}
                  onclick={toggleTentative}
                >
                  <b class="question" aria-hidden="true">?</b>
                  <span>{marked ? "Tentative" : "Mark guess"}</span>
                </button>
              {/if}
              {#if sourceKey}<button
                  class={["icon", { thumbnail: hasThumbnail }]}
                  aria-label={activePicture ? "Enlarge picture" : "View original print"}
                  title={activePicture ? "Enlarge picture" : "View original print"}
                  onclick={() => openSource(activePicture)}
                  {@attach prepareThumbnail}
                >
                  {#if hasThumbnail && thumbnailFits.current && source}
                    {#key sourceKey}<img src={source} alt="" />{/key}
                  {:else}
                    <Image size={19} />
                  {/if}</button
                >{/if}
              <button
                class="icon smallonly"
                aria-label="Keyboard options"
                onclick={() => (modal = "keyboard")}><Keyboard size={20} /></button
              >
              <button class="icon" aria-label="Previous clue" onclick={() => pick(clue - 1)}
                ><ChevronLeft size={23} /></button
              >
              <button class="icon" aria-label="Next clue" onclick={() => pick(clue + 1)}
                ><ChevronRight size={23} /></button
              >
            </div>
          </div>
          <div class="definition" dir="auto" aria-live="polite">
            <ClueText text={active?.text || "Tap a square to begin"} />
          </div>
          {#if active}
            <div
              class="pattern"
              bind:this={pattern}
              dir={active.dir === "left" || (active.dir !== "right" && puzzle.direction === "rtl")
                ? "rtl"
                : "ltr"}
            >
              {#each path as pos, i (pos)}
                <button
                  class={{ here: selected === pos }}
                  aria-label={"Letter " + (i + 1) + ", " + (room.letters[pos] || "empty")}
                  onclick={() => pick(clue, pos)}>{room.letters[pos] || ""}</button
                >
              {/each}
            </div>
          {/if}
        </div>
        <div class="clues">
          <div class="spread filters">
            <h2>Clues <span>{puzzle.clues.length}</span></h2>
            <div role="group" aria-label="Filter clues">
              {#each clueFilters as filter (filter)}
                <button
                  class="subtle"
                  aria-pressed={clueFilter === filter}
                  title={filter === "Open" ? "Unfilled or tentative words" : undefined}
                  onclick={() => (clueFilter = filter)}
                >
                  {filter}
                  {#if filter === "Tentative" && tentative.size}
                    <b>{tentative.size}</b>
                  {/if}
                </button>
              {/each}
            </div>
          </div>
          <div class="scroll" bind:this={list}>
            {#each puzzle.clues as item, i (i)}
              {#if clueFilter === "All" || (clueFilter === "Open" ? !done[i] : tentative.has(i))}
                <button
                  class={{ active: clue === i, done: done[i], tentative: tentative.has(i) }}
                  data-entry={i}
                  onclick={() => pick(i)}
                >
                  <span>{symbols[item.dir]} {item.number ?? i + 1}</span>
                  <bdi dir="auto"><ClueText text={item.text || "Untitled clue"} /></bdi>
                  {#if tentative.has(i)}
                    <b class="question" aria-label="Tentative" role="img">?</b>
                  {/if}
                </button>
              {/if}
            {/each}
            {#if clueFilter === "Tentative" && !tentative.size}
              <p>Tap ? on a word to mark it for another look.</p>
            {:else if clueFilter === "Open" && done.every(Boolean)}<p>
                All squares filled. Answers aren’t checked.
              </p>{/if}
          </div>
        </div>
        <p class="hint big">
          Tap a crossing to turn. Tab moves to the next clue. Press ? to mark a guess.
        </p>
      </aside>
      {#if touchKeys && !overview && !tucked && !showing}
        <Keys bind:hebrew press={(key) => board?.press(key)} />
      {/if}
    </main>
  {/if}
</div>

{#if modal === "edit" && account && canShare && session && puzzle}
  <EditPuzzle
    {code}
    accountId={account.id}
    current={{
      puzzle,
      roomId: session.roomId,
      photoKeys: session.photoKeys,
      loadPhotos: session.loadPhotos,
    }}
    initialClue={clue}
    close={() => (modal = null)}
  />
{:else if modal === "share" && account}
  <PuzzleShare {code} accountId={account.id} close={() => (modal = null)} />
{:else if modal === "invite"}
  <Dialog title="Invite to your room" close={() => (modal = null)}>
    <div class="stack">
      <p>Anyone with the code or link can edit your grid and see the saved print.</p>
      <button class="code" aria-label="Copy room code" onclick={() => copy(code)}>
        <span>{code}</span>{#if copied === code}<Check />{:else}<Copy size={21} />{/if}
      </button>
      <label
        >Room link<input readonly value={url} onfocus={(e) => e.currentTarget.select()} /></label
      >
      {#if failed}<p class="error" role="alert">Select the link above to copy it manually.</p>{/if}
      <button class="btn" onclick={() => copy(url)}
        >{#if copied === url}<Check size={19} />Link copied{:else}<Copy size={18} />Copy link{/if}</button
      >
      {#if typeof navigator !== "undefined" && typeof navigator.share === "function"}<button
          class="btn secondary"
          onclick={share}><Share2 size={18} />Share link</button
        >{/if}
      {#if canShare && account}
        <button class="text" onclick={() => (modal = "share")}>Share a blank puzzle instead</button>
      {/if}
    </div>
  </Dialog>
{:else if modal === "players" && room}
  <Dialog title="In this room" close={() => (modal = null)}>
    <div class="stack">
      {#if credited}<p dir="rtl">תשחץ הארץ · ירון רחמים ואורי בן־דור</p>{/if}
      {#each room.players as player (player.id)}
        <div class="line">
          <span
            class="face"
            aria-hidden="true"
            style:background={"var(--player-" + player.color + ")"}
            >{Array.from(player.name)[0].toUpperCase()}</span
          >
          <bdi>{player.name}</bdi>
          {#if player.id === session?.id}(you)
          {:else if player.cell !== null}
            <button class="subtle jump" onclick={() => jumpTo(player.cell)}
              >Find square <ChevronRight size={17} /></button
            >
          {/if}
        </div>
      {/each}
      <button class="btn" onclick={invite}><UsersRound size={19} />Invite someone</button>
    </div>
  </Dialog>
{:else if modal === "signup"}
  <AccountDialog signup initialName={user} close={() => (modal = "name")} signedIn={initialize} />
{:else if modal === "name"}
  <Dialog title="Join a room" close={() => void goto("/")}>
    <form
      class="stack"
      onsubmit={(e) => {
        e.preventDefault();
        void join();
      }}
    >
      <p>Room <b>{code}</b></p>
      <DisplayName bind:value={user} focus />
      <button class="btn" disabled={!displayName(user)}>Join room</button>
      {#if !account}<SignupPrompt signup={() => (modal = "signup")} />{/if}
    </form>
  </Dialog>
{:else if modal === "source" && previewKey && puzzle}
  {const title = $derived(
    expandedPicture ? pictureLabel(puzzle, expandedPicture) : "Original print",
  )}
  <Dialog {title} wide={previewKey === "page"} close={() => (modal = null)}>
    <div class="stack">
      {#if preview}
        <div class="source">
          <img src={preview} style:width={sourceZoom * 100 + "%"} alt={title} />
        </div>
        <label class="line"
          >Zoom<input type="range" min="1" max="4" step=".25" bind:value={sourceZoom} /></label
        >
      {:else if sourceFailed}
        <p role="alert">Couldn’t load the {expandedPicture ? "picture" : "original print"}.</p>
        <button class="btn" onclick={() => openSource(expandedPicture)}>Try again</button>
      {:else}
        <p class="line" role="status">
          <LoaderCircle class="spin" size={18} /> Loading {expandedPicture ? "picture" : "print"}…
        </p>
      {/if}
      {#if expandedPicture}
        {#each pictureClues as id (id)}
          {const item = $derived(puzzle.clues[id])}
          {const length = $derived(grid?.words[id]?.length)}
          <button
            class="btn secondary picture-answer"
            onclick={() => {
              modal = null;
              pick(id);
            }}
          >
            <b>{symbols[item.dir]} {item.number ?? id + 1}</b>
            {#if tentative.has(id)}<b class="question" aria-label="Tentative">?</b>{/if}
            <span>· {length} {length === 1 ? "letter" : "letters"}</span>
            <ChevronRight size={18} />
          </button>
        {/each}
      {:else}
        <h3 dir="auto"><ClueText text={active?.text ?? ""} /></h3>
        {#if canShare && account && session}
          <button class="btn secondary" onclick={() => (modal = "edit")}>
            <Pencil size={16} />Edit clue
          </button>
        {/if}
      {/if}
    </div>
  </Dialog>
{:else if modal === "keyboard"}
  <Dialog title="Keyboard" close={() => (modal = null)}>
    <div class="stack">
      <button class="btn" onclick={() => useKeyboard(false)}>Hebrew &amp; English</button>
      <button class="btn secondary" onclick={() => useKeyboard(true)}>Use device keyboard</button>
      <button
        class="subtle"
        onclick={() => {
          tucked = true;
          modal = null;
        }}>Hide until next tap</button
      >
      <button class="text" onclick={() => (modal = "help")}>Playing tips</button>
    </div>
  </Dialog>
{:else if modal === "help"}
  <Dialog title="Playing tips" close={() => (modal = null)}>
    <div class="stack">
      <p class="line">
        <Scan />Open Map to see the whole puzzle or save it as an image. Tap a square to play.
      </p>
      <p class="line">
        <Plus />Pinch the puzzle or use − and + to zoom. Tap the percentage to reset.
      </p>
      <p class="line">
        <Keyboard />Tap a clue to start its word, or tap a crossing twice to turn. You can move
        between letters below the clue.
      </p>
      <p class="line">
        <b class="question">?</b>Tap Mark guess or press ? to flag the selected word. A yellow
        question mark beside the switch shows when the crossing word is tentative. Tap Tentative or
        press ? again to clear the flag.
      </p>
      <p class="line">
        <Delete />Backspace clears a letter. Tab skips to the next clue. There’s no answer key.
      </p>
      {#if sourceKey}<p class="line"><Image />See the original print for this clue.</p>{/if}
    </div>
  </Dialog>
{/if}

<style>
  .jump {
    margin-left: auto;
    flex: none;
    background: var(--coral);
  }
  .line bdi {
    overflow-wrap: anywhere;
  }
  .workspace {
    display: flex;
    flex-direction: column;
    position: fixed;
    top: var(--view-top, 0px);
    left: 0;
    width: 100%;
    height: var(--view-height, 100dvh);
    padding-bottom: env(safe-area-inset-bottom);
    overflow: hidden;
  }
  .workspace:has(:global(.keys)) {
    padding-bottom: 0;
  }
  .byline {
    display: none;
  }
  @media (min-width: 950px) {
    .byline {
      display: inline-block;
      margin-left: 12px;
    }
  }
  .big {
    display: none;
  }
  header {
    min-height: 62px;
    padding: 4px 12px 6px;
    border-bottom: 1.5px solid var(--ink);
  }
  .title,
  .name {
    min-width: 0;
  }
  .home {
    display: flex;
    gap: 3px;
    align-items: center;
    height: 44px;
  }
  h1 {
    font-size: 20px;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
    width: fit-content;
    max-width: 100%;
    line-height: 1.2;
  }
  .puzzle-name {
    gap: 0;
  }
  .puzzle-name .icon {
    color: var(--action);
    width: 36px;
    height: 36px;
    margin-block: -6px;
  }
  .name span {
    font-size: 13px;
    font-weight: 650;
    color: var(--muted);
  }
  .complete {
    color: var(--action);
    font-size: 14px;
    font-weight: 800;
    min-height: 24px;
    gap: 2px;
    white-space: nowrap;
  }
  .visitors {
    gap: 8px;
  }
  .people {
    gap: 0;
    font-weight: 700;
    min-height: 44px;
  }
  .face {
    width: 32px;
    height: 32px;
    font-size: 15px;
    font-weight: 800;
    border: 2px solid var(--paper);
    color: var(--white);
    border-radius: 50%;
    display: grid;
    place-items: center;
    flex: none;
  }
  .people .face + .face {
    margin-left: -9px;
  }
  .people .face:nth-child(n + 3) {
    display: none;
  }
  .visitors .btn {
    padding: 0 12px;
  }
  .center {
    height: 80%;
    display: grid;
    place-items: center;
  }
  .message {
    max-width: min(440px, 94%);
    padding: 23px;
    text-align: center;
  }
  main,
  .desk,
  .clues {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    flex: 1;
  }
  .tools {
    container: toolbar / inline-size;
    gap: 2px;
    padding: 3px 6px;
  }
  .scales,
  .controls,
  .current .line {
    gap: 0;
  }
  .tools .subtle {
    padding-inline: 8px;
    gap: 5px;
  }
  .tools .reset {
    font-size: 14px;
    min-width: 44px;
    padding-inline: 4px;
    font-variant-numeric: tabular-nums;
  }
  .turn {
    container: switcher / inline-size;
    flex: 0 1 156px;
    min-width: 66px;
    min-height: 42px;
    font-size: 14px;
    font-weight: 700;
    gap: 5px;
    border-radius: 10px;
    white-space: nowrap;
  }
  .turn b {
    font-size: 16px;
    font-weight: 800;
  }
  .turn .question {
    width: 19px;
    height: 19px;
    font-size: 15px;
  }
  @media (hover: hover) {
    .turn:hover {
      background: var(--wash);
    }
  }
  @container switcher (width < 136px) {
    .turn span + span {
      display: none;
    }
  }
  @container switcher (width < 114px) {
    .turn span {
      font-size: 12px;
    }
    .turn b:not(.question) {
      font-size: 14px;
    }
  }
  @container switcher (width < 102px) {
    .turn span {
      display: none;
    }
  }
  /* Allow for imported print controls, three-digit clues and the desktop sidebar. */
  @container toolbar (width < 480px) {
    .tools .subtle:not(.reset) {
      min-width: 36px;
      padding-inline: 5px;
    }
    .map span,
    .print span {
      display: none;
    }
  }
  @container toolbar (width < 386px) {
    .controls .smallonly span {
      display: none;
    }
  }
  [aria-pressed="true"] {
    background: var(--ink);
    color: var(--white);
  }
  [aria-pressed="true"]:hover:not(:disabled) {
    background: var(--ink);
  }
  .play {
    overflow: auto;
    overflow-anchor: none;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
    min-height: 0;
    flex: 1;
    scrollbar-width: thin;
    scrollbar-color: var(--muted) transparent;
  }
  .canvas {
    width: max-content;
    min-width: 100%;
    min-height: 100%;
    display: grid;
    place-items: center;
    padding: 8px;
  }
  main.overview {
    display: flex;
    flex-direction: column;
  }
  .overview aside {
    display: none;
  }
  .map-actions {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: clamp(10px, 5vw, 32px);
    padding: 10px 8px 14px;
  }
  .map-actions p {
    font-size: 15px;
    text-align: center;
  }
  @media (max-height: 470px) {
    .map-actions {
      padding-block: 3px 6px;
    }
  }
  aside {
    display: contents;
  }
  .current {
    padding: 1px 14px 9px;
    background: var(--coral);
    border-block: 1.5px solid var(--ink);
    min-width: 0;
  }
  .current .line {
    justify-content: flex-end;
  }
  .current .spread {
    margin-right: -8px;
    gap: 4px;
  }
  .tentative-toggle {
    container-type: inline-size;
    width: 110px;
    min-height: 38px;
    min-width: 42px;
    gap: 5px;
    border: 1.5px solid transparent;
    border-radius: 22px;
    font-size: 14px;
    font-weight: 750;
  }
  .question {
    background: var(--gold);
    color: var(--ink);
    font: 800 17px/1 var(--display);
    display: inline-grid;
    place-items: center;
    flex: none;
    border: 1.5px solid var(--ink);
    width: 22px;
    height: 22px;
    border-radius: 50%;
  }
  .tentative-toggle[aria-pressed="false"] .question {
    background: transparent;
    border-style: dashed;
  }
  .tentative-toggle[aria-pressed="false"]:hover .question {
    background: var(--word-soft);
  }
  .tentative-toggle[aria-pressed="true"],
  .tentative-toggle[aria-pressed="true"]:hover:not(:disabled) {
    background: var(--gold);
    border-color: var(--ink);
    color: var(--ink);
  }
  .tentative-toggle[aria-pressed="true"] .question {
    color: var(--gold);
    background: var(--ink);
  }
  .tentative-toggle span {
    display: none;
  }
  @container (min-width: 90px) {
    .tentative-toggle span {
      display: inline;
      white-space: nowrap;
      font-size: clamp(12px, 13cqi, 14px);
    }
  }
  @media (min-height: 520px) {
    .current.with-crop {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      grid-template-rows: auto 1fr auto;
      align-items: center;
      column-gap: 10px;
    }
    .with-crop .spread {
      grid-column: 1/3;
      grid-row: 1;
    }
    .with-crop .definition {
      grid-column: 2;
      grid-row: 2;
    }
    .with-crop .pattern {
      grid-column: 2;
      grid-row: 3;
    }
    .current.with-crop::before {
      content: "";
      grid-column: 1;
      grid-row: 2/4;
      width: clamp(52px, 16vw, 68px);
      aspect-ratio: 1;
    }
    .current.with-crop {
      position: relative;
    }
    .current .thumbnail {
      position: absolute;
      bottom: 9px;
      left: 14px;
      width: clamp(52px, 16vw, 68px);
      height: auto;
      aspect-ratio: 1;
      border: 1px solid var(--ink);
      border-radius: 6px;
      overflow: hidden;
    }
    .thumbnail img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
      background: var(--white);
    }
  }
  .which {
    container: clue-number / inline-size;
    flex: 1 0 48px;
    font-size: 14px;
    font-weight: 650;
    display: flex;
    gap: 5px;
    align-items: center;
    white-space: nowrap;
  }
  .which b {
    font-size: 17px;
  }
  /* Keep the guess label readable when the original print button takes a slot. */
  @container clue-number (width < 122px) {
    .which span span {
      display: none;
    }
  }
  @container clue-number (width < 80px) {
    .which span {
      display: none;
    }
  }
  .definition {
    font-weight: 750;
    font-size: 20px;
    line-height: 1.2;
    padding-bottom: 2px;
    scrollbar-width: thin;
    scrollbar-color: var(--action) transparent;
    overflow-wrap: anywhere;
    overflow: auto;
    max-height: 4.6em;
    margin: 0 0 7px;
  }
  .definition:dir(rtl) {
    font-size: 22px;
  }
  .pattern {
    display: flex;
    gap: 4px;
    overflow: auto;
    scrollbar-width: thin;
  }
  .pattern button {
    flex: 1;
    min-width: 26px;
    max-width: 37px;
    height: 35px;
    background: var(--word-soft);
    border: 1.5px solid transparent;
    border-bottom: 2px solid var(--ink);
    border-radius: 5px;
    font-size: 20px;
    font-weight: 750;
  }
  .pattern button.here {
    background: var(--white);
    border-color: var(--ink);
  }
  .clues {
    container-type: inline-size;
    display: none;
    overflow: hidden;
    background: var(--white);
    border-top: 1.5px solid var(--ink);
  }
  .filters {
    padding: 5px 10px;
    gap: 3px;
    border-bottom: 1px solid var(--ink);
  }
  .filters [role="group"] {
    display: flex;
    align-items: center;
  }
  .filters .subtle {
    padding: 7px;
    font-size: 14px;
    gap: 4px;
  }
  .filters b {
    font-size: 13px;
    font-weight: 800;
    background: var(--gold);
    color: var(--ink);
    border-radius: 12px;
    min-width: 20px;
    line-height: 20px;
    padding-inline: 4px;
  }
  .filters h2 {
    font-size: 23px;
  }
  .filters h2 span {
    font-size: 15px;
    font-family: "Karla Variable", sans-serif;
    font-weight: 600;
    color: var(--muted);
    letter-spacing: 0;
  }
  @container (max-width: 332px) {
    .filters h2 span {
      display: none;
    }
  }
  .scroll {
    position: relative;
    overflow: auto;
  }
  .scroll button {
    display: flex;
    width: 100%;
    align-items: baseline;
    text-align: start;
    font-size: 17px;
    padding: 12px;
    border-bottom: 1px solid var(--line);
    min-height: 48px;
  }
  .scroll button span {
    font-size: 15px;
    min-width: 45px;
    font-weight: 700;
  }
  .scroll button.active {
    background: var(--word-soft);
    font-weight: 750;
  }
  .scroll bdi {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .scroll p {
    padding: 16px;
  }
  .done:not(.active) {
    color: var(--muted);
    text-decoration: line-through;
  }
  .showing .desk {
    flex: none;
  }
  .showing .play,
  .showing .current {
    display: none;
  }
  .showing .clues {
    display: flex;
  }
  .code {
    border: 2px dashed var(--ink);
    border-radius: 12px;
    padding: 18px 6px;
    background: var(--coral);
    font-size: 30px;
    font-weight: 800;
    letter-spacing: 0.14em;
  }
  .source {
    max-height: 55dvh;
    overflow: auto;
  }
  .source img {
    display: block;
  }
  .picture-answer span {
    margin-right: auto;
  }
  .error {
    padding: 2px 12px;
  }
  @media (max-width: 360px) {
    header {
      padding-inline: 8px;
    }
    .home img {
      display: none;
    }
    .tools {
      padding-inline: 2px;
    }
    .tools .icon {
      width: 36px;
    }
    .tools .subtle {
      font-size: 14px;
      padding-inline: 6px;
    }
    .current {
      padding-inline: 10px;
    }
    .which {
      font-size: 13px;
    }
    .visitors .btn {
      padding-inline: 9px;
    }
    .current .line .icon:not(.thumbnail) {
      width: 36px;
    }
  }
  @media (max-height: 660px) and (max-width: 760px) {
    .current {
      padding-bottom: 4px;
    }
    .definition,
    .definition:dir(rtl) {
      font-size: 18px;
      max-height: calc(2.4em + 3px);
      margin-bottom: 4px;
    }
    .pattern button {
      height: 29px;
    }
    .icon,
    .turn,
    .tools .subtle {
      height: 36px;
      min-height: 36px;
      padding-block: 4px;
    }
    .tools {
      padding-block: 0;
    }
    header {
      min-height: 50px;
      padding-block: 1px;
    }
  }
  @media (max-height: 470px) and (max-width: 760px) {
    header {
      min-height: 43px;
    }
    .name span {
      display: none;
    }
    .visitors .btn {
      min-height: 34px;
    }
    .current {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 8px;
      align-items: center;
    }
    .pattern {
      display: none;
    }
    .which {
      display: none;
    }
    @media (max-width: 560px) {
      .tentative-toggle {
        flex: none;
        width: 42px;
      }
    }
    .definition {
      margin: 0;
    }
  }
  @media (min-width: 761px) {
    .workspace {
      /* Tall displays have room for a wider grid beside the clue list. */
      --desk-width: clamp(1320px, 96dvh, 1660px);
    }
    .play {
      /* Keep auto-fit stable as a vertical scrollbar appears or disappears. */
      scrollbar-gutter: stable;
    }
    .big {
      display: flex;
    }
    .smallonly,
    .home {
      display: none;
    }
    header {
      padding: 0 max(3%, (100% - var(--desk-width))/2);
      min-height: 76px;
      gap: 16px;
    }
    .title {
      gap: 22px;
    }
    .name {
      border-left: 1px solid var(--ink);
      padding-left: 22px;
    }
    .visitors {
      gap: 16px;
    }
    .visitors .btn {
      padding-inline: 18px;
    }
    .people .face:nth-child(n + 3) {
      display: grid;
    }
    .face {
      width: 36px;
      height: 36px;
    }

    main {
      width: min(94%, var(--desk-width));
      margin: 0 auto;
      display: grid;
      grid-template-columns: minmax(0, 1fr) clamp(295px, 31%, 388px);
      gap: clamp(15px, 2.6vw, 40px);
      padding: 20px 0;
    }
    aside {
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-height: 0;
      min-width: 0;
    }
    .tools {
      padding: 0 0 9px;
    }
    .scales,
    .controls {
      gap: 5px;
    }
    .current,
    .clues {
      border-radius: 16px;
      border: 2px solid var(--ink);
    }
    .current {
      padding: 9px 18px 18px;
      box-shadow: 2px 3px var(--ink);
    }
    @media (max-width: 1100px) {
      .current {
        padding-inline: 12px;
      }
      .current .line .icon:not(.thumbnail) {
        width: 36px;
      }
    }
    .definition,
    .definition:dir(rtl) {
      font-size: clamp(22px, 1.8vw, 27px);
      margin: 6px 0 16px;
      max-height: 25dvh;
    }
    .current .pattern button {
      height: 39px;
    }
    .clues {
      display: flex;
    }
    .scroll button {
      padding: 13px 16px;
    }
    .scroll button:not(.active):hover {
      background: var(--wash);
    }
    .filters {
      padding: 10px 15px;
    }
    .hint {
      font-size: 14px;
    }
    .showing .desk {
      flex: 1;
    }
    .showing .play {
      display: block;
    }
    .showing .current {
      display: block;
    }
  }
  @media (min-width: 761px) and (max-height: 520px) {
    /* Leave the filter and its results reachable on short landscape screens. */
    header {
      min-height: 55px;
    }
    main {
      padding-block: 8px;
    }
    aside {
      gap: 8px;
      overflow-y: auto;
    }
    .hint {
      display: none;
    }
    .current,
    .filters {
      padding: 4px 10px;
    }
    .definition,
    .definition:dir(rtl) {
      max-height: 2.5em;
      font-size: 18px;
      margin: 2px 0;
    }
    .clues {
      min-height: 114px;
    }
  }
</style>
