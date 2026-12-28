import type { Puzzle } from "../../src/lib/puzzle";

export const mini: Puzzle = {
  title: "Pocket Words",
  kind: "crossword",
  direction: "ltr",
  rows: 5,
  cols: 5,
  blocks: [0, 4, 20, 24],
  clues: [
    { cell: null, start: 1, dir: "right", number: 1, text: "Buff with a cloth" },
    { cell: null, start: 1, dir: "down", number: 1, text: "Swift, as a reply" },
    { cell: null, start: 2, dir: "down", number: 2, text: "Higher of two decks" },
    { cell: null, start: 3, dir: "down", number: 3, text: "The underside of a plane" },
    { cell: null, start: 5, dir: "right", number: 4, text: "Sheet in a printer tray" },
    { cell: null, start: 5, dir: "down", number: 4, text: "Settle a bill" },
    { cell: null, start: 9, dir: "down", number: 5, text: "Shade of a ripe tomato" },
    { cell: null, start: 10, dir: "right", number: 6, text: "Fruit in a classic tarte Tatin" },
    { cell: null, start: 15, dir: "right", number: 7, text: "Crop from a harvest" },
    { cell: null, start: 21, dir: "right", number: 8, text: "Opposite of “wet”" },
  ],
};

export const arrows: Puzzle = {
  title: "Pocket Arrows",
  kind: "arrowword",
  direction: "ltr",
  rows: 7,
  cols: 7,
  blocks: [0, 48],
  clues: [
    { cell: 1, start: 8, dir: "down", text: "Gym pants" },
    { cell: 2, start: 9, dir: "down", text: "Recluse" },
    { cell: 3, start: 10, dir: "down", text: "Hearing organ" },
    { cell: 4, start: 11, dir: "down", text: "“__ if!”" },
    { cell: 5, start: 12, dir: "down", text: "Come back" },
    { cell: 6, start: 13, dir: "down", text: "Coin openings" },
    { cell: 7, start: 8, dir: "right", text: "Garden scissors" },
    { cell: 14, start: 15, dir: "right", text: "Ferret’s kin" },
    { cell: 21, start: 22, dir: "right", text: "Make a mistake" },
    { cell: 25, start: 26, dir: "right", text: "A __ Z" },
    { cell: 25, start: 32, dir: "down", text: "For each" },
    { cell: 28, start: 29, dir: "right", text: "I __" },
    { cell: 31, start: 32, dir: "right", text: "Place" },
    { cell: 31, start: 38, dir: "down", text: "“Who, __?”" },
    { cell: 35, start: 36, dir: "right", text: "They count down" },
    { cell: 42, start: 43, dir: "right", text: "Ship’s rear" },
  ],
};
