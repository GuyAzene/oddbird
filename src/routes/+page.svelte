<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { goto, invalidate } from "$app/navigation";
  import { PUBLIC_CONVEX_URL } from "$app/env/public";
  import {
    CircleHelp,
    ChevronDown,
    ArrowRight,
    LoaderCircle,
    Camera,
    Images,
    ChevronRight,
    History,
    UserRound,
    X,
  } from "@lucide/svelte";
  import { api } from "../../convex/_generated/api";
  import { auth, accountClient } from "../lib/auth";
  import { authReturn, verifySignInPath } from "../lib/authReturn";
  import { ScanAccessError, scanLimit, type ScanUsage } from "../lib/scanQuota";
  import Account from "../lib/Account.svelte";
  import DisplayName from "../lib/DisplayName.svelte";
  import SignupPrompt from "../lib/SignupPrompt.svelte";
  import { displayName } from "../lib/displayName";
  import Library from "../lib/Library.svelte";
  import Brand from "../lib/Brand.svelte";
  import Cover from "../lib/Cover.svelte";
  import Dialog from "../lib/Dialog.svelte";
  import Review from "../lib/Review.svelte";
  import type { Puzzle } from "../lib/puzzle";
  import { createRoom, activeRooms } from "../lib/realtime";
  import {
    activateProfile,
    activeProfile,
    name,
    saveName,
    getRecent,
    saveRecent,
    type Recent,
  } from "../lib/profile";
  import { importPuzzle, manualDraft, photo, type Draft } from "../lib/reader";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  type Modal =
    | "upload"
    | "join"
    | "help"
    | "profile"
    | "auth"
    | "verify"
    | "password"
    | "delete"
    | "reading"
    | null;
  let modal = $state<Modal>(null);
  const account = $derived(data.home?.user);
  let localName = $state<string>();
  const user = $derived(localName ?? displayName(account?.name));
  let signupName = $state<string | null>(null);
  let destination = $state("/");
  let scans = $derived(data.home?.scans);
  const remaining = $derived(scanLimit - (scans?.used ?? 0));
  const resets = $derived(
    scans
      ? new Date(scans.resetAt).toLocaleDateString("en", {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        })
      : "",
  );
  function updateUsage(next: ScanUsage) {
    if (scanOwner !== account?.id) return;
    if (
      !scans ||
      next.resetAt > scans.resetAt ||
      (next.resetAt === scans.resetAt && next.used >= scans.used)
    )
      scans = next;
  }
  let resumeFor: string | undefined;
  let editName = $state(""),
    code = $state(""),
    error = $state(""),
    status = $state("");
  const items = $derived(data.home?.items ?? []);
  let loginStatus = $state("");
  let verificationToken = "";
  let historyError = $state("");
  let forgetting = $state("");
  let recent = $state.raw<Recent[]>([]);
  let scanOwner: string | undefined;
  let draft = $state.raw<Draft | null>(null);
  let unreadable = $state.raw<HTMLCanvasElement>();
  let fileInput = $state<HTMLInputElement>();
  let busy = $state(false),
    dragging = $state(false);
  let active: AbortController | undefined;
  const history: Recent[] = $derived(data.home?.joined ?? (data.failed ? [] : recent));
  function refreshHome() {
    return invalidate("oddbird:home");
  }
  async function signedIn(id: string) {
    const path = modal === "join" ? joinDestination() : destination;
    if (path.startsWith("/room/") || path.startsWith("/share/")) {
      await goto(path);
      return;
    }
    const join = modal === "join";
    resumeFor = id;
    await refreshHome();
    if (data.failed || account?.id !== id) {
      location.replace(path);
      return;
    }
    signupName = null;
    if (join) editName = name(account);
    else show(path === "/?scan=1" ? "upload" : path === "/?join=1" ? "join" : null);
  }
  onMount(() => {
    const params = new URL(location.href).searchParams;
    const status = params.get("login");
    if (status === "verify") {
      const fragment = new URLSearchParams(location.hash.slice(1));
      destination = authReturn(fragment.get("returnTo"));
      verificationToken = fragment.get("token") ?? "";
      if (!verificationToken) loginStatus = "expired";
      modal = verificationToken ? "verify" : "auth";
      void goto("/", { replace: true, reset: false });
    } else if (status === "expired" || status === "reset") {
      destination = authReturn(params.get("returnTo"));
      loginStatus = status;
      modal = "auth";
      void goto("/", { replace: true, reset: false });
    } else if (params.get("scan") === "1" || params.get("join") === "1") {
      show(params.get("scan") === "1" ? "upload" : "join");
      void goto("/", { replace: true, reset: false });
    }
    const refresh = () => void refreshHome();
    const changed = (event: StorageEvent) => {
      if (event.key === activeProfile) refresh();
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", changed);
    };
  });
  function finishVerification(choice: "confirm" | "password" | "cancel") {
    const token = verificationToken;
    verificationToken = "";
    if (choice === "confirm" && token) {
      location.replace(verifySignInPath(token, destination));
    } else {
      modal = choice === "password" ? "auth" : null;
    }
  }
  async function importShortcuts(id: string, previous: Recent[]) {
    try {
      const client = await accountClient(id);
      const codes = previous.map((item) => item.code);
      await client.mutation(api.library.importRecents, { codes });
      if (loadedAccount !== id) return;
      saveRecent(
        getRecent(id).filter((item) => !codes.includes(item.code)),
        id,
      );
      await refreshHome();
    } catch {
      if (loadedAccount === id)
        historyError = "Couldn’t sync recent rooms. Your shortcuts are still on this device.";
    }
  }
  let loadedAccount: string | undefined;
  $effect(() => {
    if (data.failed) return;
    const id = account?.id ?? "";
    if (loadedAccount === id) return;
    // A magic link may open in a second tab. Restore the requested action,
    // never another account's photo or draft.
    const resume = loadedAccount === "" && id === resumeFor;
    const resumeScan = untrack(() => modal === "auth" && destination === "/?scan=1" && !!id);
    if (loadedAccount !== undefined && !(resume && untrack(() => modal === "join"))) {
      active?.abort();
      draft = null;
      unreadable = undefined;
      modal = resumeScan ? "upload" : null;
      signupName = null;
    }
    resumeFor = undefined;
    loadedAccount = id;
    activateProfile(account?.id);
    localName = name(account);
    const previous = getRecent(account?.id);
    historyError = "";
    recent = id ? [] : previous;
    if (id && previous.length) void importShortcuts(id, previous);
    else if (previous.length && PUBLIC_CONVEX_URL) {
      void activeRooms(
        PUBLIC_CONVEX_URL,
        previous.map((item) => item.code),
      )
        .then((codes) => {
          if (loadedAccount !== id) return;
          recent = recent.filter((item) => codes.includes(item.code));
          if (recent.length !== previous.length) saveRecent(recent, id || undefined);
        })
        .catch(() => {
          /* Retain shortcuts while offline. */
        });
    }
    if (untrack(() => modal === "join")) editName = user;
  });

  async function signOut() {
    busy = true;
    try {
      const result = await auth.signOut();
      if (result.error) throw new Error();
      activateProfile();
      modal = null;
      await refreshHome();
    } catch {
      error = "Couldn’t sign out. Try again.";
    } finally {
      busy = false;
    }
  }
  function show(next: Modal) {
    if (busy) return;
    active?.abort();
    // The Worker may already have counted an upload whose response was cancelled.
    if (modal === "reading" && !next) void refreshHome();
    unreadable = undefined;
    error = "";
    code = "";
    editName = user;
    loginStatus = "";
    destination = next === "upload" ? "/?scan=1" : "/";
    if (next === "upload" && scans && scans.resetAt <= Date.now()) {
      scans = undefined;
      void refreshHome();
    }
    modal = next === "upload" && !account ? "auth" : next;
    dragging = false;
  }
  function updateName() {
    localName = displayName(editName);
    saveName(user, account?.id);
  }
  async function enter(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    busy = true;
    try {
      updateName();
      if (!PUBLIC_CONVEX_URL)
        throw new Error("Start the Convex backend and reload the app to create a room.");
      await goto("/room/" + roomCodeFrom(code));
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }
  async function start(puzzle: Puzzle, player: string) {
    if (!draft || busy) return;
    busy = true;
    try {
      if (!PUBLIC_CONVEX_URL) throw new Error("Connect to Convex before creating a room.");
      const expected = scanOwner;
      if (!expected || expected !== account?.id)
        throw new Error("Your session changed. Check your connection and try again.");
      const client = await accountClient(expected);
      const roomCode = await createRoom(PUBLIC_CONVEX_URL, puzzle, client);
      if (expected !== account?.id) return;
      editName = player;
      updateName();
      await goto("/room/" + roomCode);
    } finally {
      busy = false;
    }
  }
  async function upload(file?: File) {
    if (!file || busy) return;
    if (!account || remaining <= 0) return show("upload");
    scanOwner = account.id;
    show("reading");
    const op = new AbortController();
    active = op;
    try {
      const data = await importPuzzle(
        file,
        (t) => {
          if (!op.signal.aborted) status = t;
        },
        op.signal,
        scanOwner,
        updateUsage,
      );
      if (!op.signal.aborted) {
        draft = data;
        modal = null;
        window.scrollTo(0, 0);
      }
    } catch (e) {
      // Keep a decodable scan available for manual transcription if layout recovery failed.
      if (op.signal.aborted) return;
      if (e instanceof ScanAccessError) {
        if (e.usage) updateUsage(e.usage);
        show("upload");
        if (e.status === 401) {
          loginStatus = "session";
          modal = "auth";
        } else if (e.status !== 429) error = e.message;
        return;
      }
      const original = await photo(file).catch(() => undefined);
      if (!op.signal.aborted) {
        show("upload");
        unreadable = original;
        error = (e as Error).message;
      }
    }
  }

  function transcribe() {
    if (!unreadable) return;
    draft = manualDraft(unreadable);
    show(null);
    window.scrollTo(0, 0);
  }
  let camera = $state<HTMLInputElement>();
  function roomCodeFrom(raw: string) {
    return raw
      .trim()
      .toUpperCase()
      .replace(/^.*\/ROOM\//, "")
      .split(/[/?#]/)[0]
      .replace(/[\s-]/g, "");
  }
  function joinDestination() {
    const path = authReturn("/room/" + roomCodeFrom(code));
    return path === "/" ? "/?join=1" : path;
  }
  function chooseFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    void upload(input.files?.[0]);
    input.value = "";
  }
  async function forget(room: Recent) {
    if (!account) {
      recent = recent.filter((r) => r.code !== room.code);
      saveRecent(recent);
      return;
    }
    if (forgetting) return;
    forgetting = room.code;
    historyError = "";
    try {
      const client = await accountClient(account.id);
      await client.mutation(api.library.forget, { code: room.code });
      await refreshHome();
    } catch {
      historyError = "Couldn’t remove that shortcut. Try again.";
    } finally {
      forgetting = "";
    }
  }
</script>

<svelte:head>
  <title>{draft ? "Your puzzle · Oddbird" : "Oddbird — Crosswords & arrowwords"}</title>
</svelte:head>

{#if !draft}<header class="spread container">
    <Brand />
    <nav class="line">
      <button class="subtle" onclick={() => show("help")} aria-label="How to play"
        ><CircleHelp size={22} /><span class="desktop">How to play</span></button
      >
      {#if !account}
        <button class="subtle login" onclick={() => show("auth")}>Sign in</button>
      {/if}
      <button
        class="profile"
        onclick={() => show("profile")}
        aria-label={account ? "Account settings" : "Edit display name"}
        ><span class="avatar"
          >{#if user}{Array.from(user)[0].toUpperCase()}{:else}<UserRound size={18} />{/if}</span
        >{#if user}<bdi class={{ guest: !account }}>{user}</bdi>{/if}<ChevronDown
          size={16}
        /></button
      >
    </nav>
  </header>{/if}

<main class="container">
  {#if draft}
    {#key draft}
      <Review
        {draft}
        {user}
        onCancel={() => (draft = null)}
        onUpload={() => show("upload")}
        onStart={start}
      />
    {/key}
  {:else}
    <div class={["choices", { returning: history.length > 0 || items.length > 0 }]}>
      <button class="choice" onclick={() => show("upload")}>
        <span class="art"><Cover index={1} /></span>
        <span class="info"
          ><strong>Scan a puzzle</strong><span
            >{account
              ? remaining
                ? `${remaining} of ${scanLimit} scans left this month`
                : `Scans reset ${resets}`
              : "Sign in to take or upload a photo"}</span
          ></span
        >
        <span class="go"><ArrowRight size={24} strokeWidth={2.5} /></span>
      </button>
      <button class="choice" onclick={() => show("join")}>
        <span class="art"><Cover index={2} /></span>
        <span class="info"
          ><strong>Join a room</strong><span
            >{account
              ? "Use a code or invite link"
              : "Use a code or link · No account needed"}</span
          ></span
        >
        <span class="go"><ArrowRight size={24} strokeWidth={2.5} /></span>
      </button>
    </div>
    {#if data.failed}
      <p role="alert" class="error">
        Couldn’t open your account. <button class="text" onclick={refreshHome}>Try again</button>
      </p>
    {:else if account}
      {#key account.id}
        <Library accountId={account.id} {items} changed={refreshHome} />
      {/key}
    {/if}
    {#if historyError}<p role="alert" class="error">{historyError}</p>{/if}
    {#if history.length}
      <section>
        <div class="spread">
          <h2>{account ? "Rooms you joined" : "Recent rooms"}</h2>
          <History size={21} />
        </div>
        <p class="history-note">
          {account
            ? "Removing a shortcut here keeps the room open for everyone."
            : "Saved on this device until the rooms expire."}
        </p>
        {#each history as room (room.code)}
          <div class="room">
            <a class="line" href={"/room/" + room.code}
              ><div>
                <bdi>{room.title}</bdi><small
                  >{room.progress}% filled{#if !account && room.scanned !== undefined}
                    · {room.scanned ? "Your scan" : "Joined room"}{/if}</small
                >
              </div>
              <b>{room.code}</b><ChevronRight size={18} /></a
            >
            <button
              class="icon"
              disabled={!!forgetting}
              onclick={() => forget(room)}
              aria-label={"Remove " + room.code + " from recent rooms"}
              title="Remove from recents"
              >{#if forgetting === room.code}<LoaderCircle class="spin" size={16} />{:else}<X
                  size={16}
                />{/if}</button
            >
          </div>
        {/each}
      </section>
    {/if}
  {/if}
</main>

{#if account}
  <input bind:this={fileInput} type="file" accept="image/*" onchange={chooseFile} />
  <input
    bind:this={camera}
    type="file"
    capture="environment"
    accept="image/*"
    onchange={chooseFile}
  />
{/if}
{#if signupName !== null}
  <Account
    signup
    initialName={signupName}
    close={() => (signupName = null)}
    {signedIn}
    returnTo={modal === "join" ? joinDestination() : "/"}
  />
{:else if modal === "verify"}
  <Dialog title="Verify your email" close={() => finishVerification("cancel")}>
    <div class="stack">
      <p>
        This account was created with a password before the email address was verified. For your
        security, signing in with this link will <strong>remove the old password</strong>
        and sign you out on other devices.
      </p>
      <p>Your puzzles stay saved. You can set a new password later in your account.</p>
      <button class="btn" onclick={() => finishVerification("confirm")}>Verify and sign in</button>
      <button class="text" onclick={() => finishVerification("password")}
        >Use my password instead</button
      >
    </div>
  </Dialog>
{:else if modal === "auth" || modal === "password" || modal === "delete"}
  <Account
    close={() => show(null)}
    initialName={user}
    {signedIn}
    returnTo={destination}
    changePassword={modal === "password"}
    deleteAccount={modal === "delete"}
    accountEmail={modal === "auth" ? undefined : account?.email}
    initialNotice={loginStatus === "reset"
      ? "Password updated. Sign in with your new password."
      : ""}
    initialError={loginStatus === "session"
      ? "Sign in again to continue scanning."
      : loginStatus === "expired"
        ? "This sign-in link expired or was already used. Request a new one."
        : ""}
  />
{:else if modal === "upload" && account}
  <Dialog title={remaining ? "Scan a puzzle" : "Monthly limit reached"} close={() => show(null)}>
    <div class="stack">
      {#if !remaining}
        <p>
          You’ve used all {scanLimit} scans. You’ll get {scanLimit} more on
          <strong>{resets}</strong> at midnight UTC.
        </p>
        <p>You can still play your puzzles and join friends’ rooms.</p>
        {#if draft}
          <button class="btn" onclick={() => show(null)}>Back to your puzzle</button>
        {:else}
          <button class="btn" onclick={() => show("join")}
            >Join a room <ArrowRight size={19} /></button
          >
          <button class="text" onclick={() => show(null)}>Back to home</button>
        {/if}
      {:else}
        <div class="allowance">
          <strong>{remaining} of {scanLimit} scans left</strong>
          {#if resets}<span>Resets {resets}</span>{/if}
        </div>
        <p>
          Fit the whole puzzle and its clues in the frame. Each photo counts once when reading
          starts, even if you cancel.
        </p>
        <button class="btn camera" onclick={() => camera?.click()}
          ><Camera size={21} />Take a photo</button
        >
        <button
          class={["drop", { dragging }]}
          onclick={() => fileInput?.click()}
          ondragover={(e) => {
            e.preventDefault();
            dragging = true;
          }}
          ondragleave={() => (dragging = false)}
          ondrop={(e) => {
            e.preventDefault();
            dragging = false;
            void upload(e.dataTransfer?.files[0]);
          }}
        >
          <Images size={28} /><strong
            >Choose a photo <span class="desktop">or drop it here</span></strong
          >
          <span>JPEG, PNG or WebP · up to 30 MB</span>
        </button>
        <p class="privacy">
          {#if data.readerName}
            {data.readerName} reads the page or clue images. Flagged clues get a second look as part of
            this scan.
          {:else}
            Automatic reading is unavailable. You can enter clues by hand.
          {/if}
          Your room can see saved images. Crop out anything private.
        </p>
        {#if error}<div class="error" role="alert">{error}</div>{/if}
        {#if unreadable}<button class="btn secondary" onclick={transcribe}
            >Transcribe this photo by hand</button
          >{/if}
      {/if}
    </div>
  </Dialog>
{:else if modal === "reading"}
  <Dialog title="Reading the page" close={() => show(null)}>
    <div class="stack">
      <div class="line" role="status"><LoaderCircle class="spin" />{status}</div>
      <button class="btn secondary" onclick={() => show(null)}>Cancel</button>
    </div>
  </Dialog>
{:else if modal === "help"}
  <Dialog title="How to play" close={() => show(null)}>
    <div class="stack">
      <p>
        Choose <b>Scan a puzzle</b> to bring in your own crossword or arrowword. Oddbird rereads
        unclear clues. Confirm each flagged clue against the print before you open the room. You can
        change the puzzle name or fix a clue later with the pencil in your room or in
        <b>My puzzles</b>.
      </p>
      <h3>Follow the arrow</h3>
      <p>
        Tap a clue to highlight its answer. A bent arrow points along the word once it reaches the
        first square. Tap a crossing again to switch words.
      </p>
      <h3>Take it one word at a time</h3>
      <p>
        Type in the grid or tap a slot below the clue to jump there. Tab moves to the next clue.
        Backspace erases. There’s no answer key.
      </p>
      <h3>Pass it on</h3>
      <p>
        Invite a friend with your room code or link. Everyone in the room can see and edit the
        letters live. Use the share button in My puzzles to give a friend a blank copy.
      </p>
      <p>
        Join by code without an account. Sign in to scan up to {scanLimit} puzzles each month. A scan
        stays available for 14 days after the latest letter change across copies.
      </p>
      <button class="btn" onclick={() => show(null)}>Got it</button>
    </div>
  </Dialog>
{:else if modal}
  <Dialog
    title={modal === "profile" ? (account ? "Your account" : "Your name") : "Join a room"}
    close={() => show(null)}
  >
    <form
      class="stack"
      onsubmit={(e) => {
        if (!displayName(editName)) {
          e.preventDefault();
          return;
        }
        if (modal === "profile") {
          e.preventDefault();
          updateName();
          show(null);
        } else if (modal === "join" && !/^[A-Z0-9]{6}$/.test(roomCodeFrom(code))) {
          e.preventDefault();
          error = "Check the six letters and numbers in your code.";
        } else void enter(e);
      }}
    >
      {#if modal === "profile" && account}
        <p class="email">{account.email}</p>
      {/if}
      {#if modal === "join"}
        <label
          >Room code or invite link<input
            data-focus
            placeholder="Six-character code"
            required
            autocapitalize="characters"
            spellcheck="false"
            bind:value={code}
          /></label
        >
      {/if}
      <DisplayName bind:value={editName} focus={modal === "profile"} />
      {#if error}<div class="error" role="alert">{error}</div>{/if}
      <button class="btn" disabled={busy || !displayName(editName)}>
        {modal === "profile" ? "Save name" : "Join room"}
        {#if busy}<LoaderCircle class="spin" size={18} />{:else}<ArrowRight size={19} />{/if}
      </button>
      {#if modal === "profile" && account}
        <button type="button" class="btn secondary" onclick={() => show("password")}
          >Set or change password</button
        >
        <div class="spread">
          <button type="button" class="text" disabled={busy} onclick={signOut}>Sign out</button>
          <button type="button" class="text danger" disabled={busy} onclick={() => show("delete")}
            >Delete account</button
          >
        </div>
      {:else if modal === "profile"}
        <div class="spread">
          <button type="button" class="text" onclick={() => show("auth")}>Sign in</button>
          <button type="button" class="text" onclick={() => (signupName = editName)}
            >Create an account</button
          >
        </div>
      {:else if !account}
        <SignupPrompt signup={() => (signupName = editName)} />
      {/if}
    </form>
  </Dialog>
{/if}

<style>
  .container {
    width: min(1136px, calc(100% - 36px));
    margin: auto;
  }
  header {
    height: 77px;
    border-bottom: 1.5px solid var(--ink);
  }
  nav {
    gap: 5px;
  }
  @media (max-width: 410px) {
    .profile > :global(svg),
    .profile bdi.guest {
      display: none;
    }
    nav {
      gap: 2px;
    }
    .subtle {
      padding-inline: 6px;
    }
  }
  .login {
    color: var(--action);
    padding-inline: 5px;
  }
  .email {
    overflow-wrap: anywhere;
  }
  .profile {
    font-weight: 750;
    gap: 6px;
    min-height: 44px;
  }
  .profile bdi {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 20vw;
  }
  .avatar {
    display: grid;
    place-items: center;
    border: 1.5px solid var(--ink);
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: var(--gold);
    font-size: 17px;
    font-weight: 800;
  }
  main {
    padding-bottom: 42px;
  }
  .choices {
    display: grid;
    gap: clamp(16px, 2.7dvh, 26px);
    padding-top: clamp(22px, 4.2dvh, 45px);
    margin: auto;
    max-width: 480px;
  }
  .choice {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 10px;
    text-align: left;
    background: var(--coral);
    padding: 14px 20px 21px;
    border-radius: 22px;
    border: 2px solid var(--ink);
    box-shadow: 3px 4px var(--ink);
  }
  .choice + .choice {
    background: var(--mint);
  }
  .art {
    grid-column: span 2;
    justify-self: center;
    width: min(84%, 32dvh);
  }
  .info {
    display: grid;
    gap: 5px;
  }
  .info strong {
    font: 800 clamp(28px, 8.2vw, 36px)/1.08 var(--display);
    letter-spacing: -0.04em;
  }
  .info span {
    font-size: clamp(14px, 4vw, 17px);
    font-weight: 600;
    letter-spacing: -0.025em;
  }
  .go {
    width: 45px;
    height: 45px;
    border: 2px solid;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--white);
  }
  .choice:active:not(:disabled) {
    box-shadow: 0 1px var(--ink);
    transform: translate(2px, 3px);
  }
  @media (hover: hover) {
    .choice:hover {
      transform: translateY(-4px);
      box-shadow: 4px 7px var(--ink);
    }
    .choice:hover .go {
      background: var(--ink);
      color: var(--white);
      border-color: var(--ink);
    }
  }
  section {
    margin-top: 38px;
  }
  section .spread {
    margin-bottom: 18px;
  }
  .room {
    display: flex;
    align-items: center;
    gap: 3px;
    border-top: 1px solid var(--line);
  }
  .room a {
    flex: 1;
    min-width: 0;
    padding: 16px 0;
    text-decoration: none;
  }
  .room a:hover {
    text-decoration: underline;
  }
  .room bdi {
    font-weight: 760;
    font-size: 19px;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
    margin-right: auto;
  }
  .room b {
    letter-spacing: 0.05em;
  }
  .room a div {
    display: grid;
    min-width: 0;
    flex: 1;
    gap: 4px;
  }
  .room small,
  .history-note {
    color: var(--muted);
    font-size: 14px;
  }
  .history-note {
    margin: -10px 0 12px;
  }
  .danger {
    color: var(--error);
  }
  .drop {
    display: grid;
    border: 2px dashed var(--action);
    background: var(--action-soft);
    padding: 25px 8px;
    border-radius: 14px;
    font-size: 15px;
  }
  .allowance {
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 10px;
    font-size: 15px;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--clue);
  }
  .drop :global(svg) {
    margin: auto;
  }
  .drop strong {
    font-size: 18px;
  }
  .drop.dragging,
  .drop:hover {
    background: var(--mint);
  }
  .privacy {
    font-size: 14px;
  }
  @media (pointer: fine) and (min-width: 761px) {
    .camera {
      display: none;
    }
  }
  @media (max-width: 365px) {
    .profile bdi {
      display: none;
    }
    .container {
      width: calc(100% - 26px);
    }
    .choice {
      padding: 9px 14px 16px;
    }
    .go {
      height: 39px;
      width: 39px;
    }
  }
  @media (max-width: 699px) {
    .returning {
      padding-top: 22px;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
    }
    .returning .art {
      grid-column: 1;
      width: min(86%, 135px);
    }
    .returning .choice {
      grid-template-columns: 1fr;
      padding: 12px 4px 14px;
      gap: 9px;
      text-align: center;
      border-radius: 18px;
    }
    .returning .info strong {
      font-size: clamp(18px, 5.2vw, 24px);
    }
    .returning .go,
    .returning .info span {
      display: none;
    }
  }
  @media (min-width: 700px) {
    .container {
      width: min(1110px, 91%);
    }
    header {
      height: 96px;
    }
    nav {
      gap: 24px;
    }
    .choices,
    section {
      max-width: 924px;
      margin-inline: auto;
    }
    .choices {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: clamp(24px, 3.1vw, 42px);
      padding-top: clamp(32px, 10dvh, 100px);
    }
    .choice {
      padding: 7% 7% 8%;
      gap: 28px 6px;
    }
    .art {
      width: 90%;
    }
    .info strong {
      font-size: clamp(29px, 3.1vw, 40px);
    }
    .info span {
      font-size: clamp(15px, 1.5vw, 18px);
    }
    .go {
      width: clamp(44px, 4vw, 54px);
      height: auto;
      aspect-ratio: 1;
    }
    section {
      margin-top: 64px;
    }
    .returning {
      padding-top: 30px;
    }
    .returning .choice {
      grid-template-columns: 30% 1fr;
      gap: 6%;
      padding: 5%;
      border-radius: 18px;
    }
    .returning .art {
      grid-column: 1;
      width: 100%;
    }
    .returning .info strong {
      font-size: clamp(24px, 2.5vw, 32px);
    }
    .returning .info span {
      font-size: clamp(14px, 1.4vw, 16px);
    }
    .returning .go {
      display: none;
    }
  }
</style>
