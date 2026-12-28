import { expect, it, vi } from "vite-plus/test";
import type { Puzzle } from "../src/lib/puzzle";
import { connectRoom, createRoom, type Room, type Session } from "../src/lib/realtime";

// Two Hebrew rows [1, 0] and [3, 2], crossed by columns [1, 3] and [0, 2].
const puzzle: Puzzle = {
  title: "משפחה",
  rows: 2,
  cols: 2,
  kind: "crossword",
  direction: "rtl",
  blocks: [],
  clues: [
    { cell: null, start: 1, dir: "left", text: "אבא" },
    { cell: null, start: 1, dir: "down", text: "אמא" },
    { cell: null, start: 0, dir: "down", text: "ילד" },
    { cell: null, start: 3, dir: "left", text: "אוכל במדבר" },
  ],
};

// Opt in with REALTIME_TEST_URL=http://127.0.0.1:3210. Creates one guest room locally.
const url = process.env.REALTIME_TEST_URL ?? "";
it.runIf(/^http:\/\/127\.0\.0\.1:\d+$/.test(url))(
  "keeps guest guesses in sync through crossings, confirmation, edits and departures",
  async () => {
    const code = await createRoom(url, puzzle);
    const errors: string[] = [];
    const report = (error: string) => errors.push(error);
    let a: Room | undefined;
    let b: Room | undefined;
    let second: Session | undefined;
    const first = await connectRoom(url, code, "Ari", (room) => (a = room), report);
    function both(letters: Room["letters"], tentative: number[], partner = "Ben") {
      return vi.waitFor(() => {
        for (const room of [a, b]) {
          expect(room?.letters).toEqual(letters);
          expect(room?.tentative).toEqual(tentative);
          expect(room?.players.map(({ name }) => name).sort()).toEqual(["Ari", partner]);
        }
      });
    }
    try {
      second = await connectRoom(url, code, "Ben", (room) => (b = room), report);
      await both({}, []);
      const guess = first.setTentative(0, true);
      expect(a?.tentative).toEqual([0]);
      await guess;
      await both({}, [0]);

      // Each guest sees their own letter before the WebSocket can acknowledge it.
      const left = first.write(1, "א");
      expect(a?.letters).toEqual({ 1: "א" });
      const right = second.write(0, "ב");
      expect(b?.letters).toEqual({ 0: "ב" });
      await Promise.all([left, right]);
      const top = { 1: "א", 0: "ב" };
      await both(top, [0]);
      await second.setTentative(0, false);
      await both(top, []);

      // Complete both down clues with final Hebrew letters from a real keyboard.
      await second.write(3, "ם");
      await both({ ...top, 3: "מ" }, []);
      await first.write(2, "ן");
      const full = { ...top, 3: "מ", 2: "נ" };
      await both(full, []);

      // Both guesses cross at square 3. Confirming one keeps the other marked.
      await Promise.all([first.setTentative(1, true), second.setTentative(3, true)]);
      await both(full, [1, 3]);
      await first.write(3, "מ");
      await both(full, [1, 3]);
      await first.write(3, "ג");
      const corrected = { ...full, 3: "ג" };
      await both(corrected, [1, 3]);
      await first.setTentative(1, false);
      await both(corrected, [3]);

      second.close();
      await vi.waitFor(() => {
        expect(a?.players).toHaveLength(1);
        expect(a?.letters).toEqual(corrected);
        expect(a?.tentative).toEqual([3]);
      });
      // A guest who joins later can see and confirm the previous guest's guess.
      b = undefined;
      second = await connectRoom(url, code, "Cal", (room) => (b = room), report);
      await both(corrected, [3], "Cal");
      await second.setTentative(3, false);
      await both(corrected, [], "Cal");
      await first.write(0, "");
      await both({ 1: "א", 2: "נ", 3: "ג" }, [], "Cal");
      expect(errors).toEqual([]);
    } finally {
      first.close();
      second?.close();
    }
  },
  20_000,
);
