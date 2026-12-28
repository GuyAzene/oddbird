import { expect, it } from "vite-plus/test";
import { displayClue, normalizeBlanks, spokenClue } from "../src/lib/blanks";

it("renders one continuous blank for a printed line, including legacy OCR spacing", () => {
  for (const line of ["_", "__", "____", "_ _", "_\u00a0_ _", "_\u200b_", "＿", "―"]) {
    const text = `this ${line} thing`;
    expect(normalizeBlanks(text)).toBe("this __ thing");
    expect(displayClue(text)).toBe("this ― thing");
    expect(spokenClue(text)).toBe("this (blank) thing");
  }
});

it("keeps distinct blanks, attached prefixes and punctuation when editing", () => {
  expect(displayClue("לילה טוב __ __")).toBe("לילה טוב ― ―");
  expect(displayClue("באי ה_ _ אין עצים")).toBe("באי ה― אין עצים");
  expect(displayClue("רוח __ ≈ משב __")).toBe("רוח ― ≈ משב ―");
  expect(displayClue("ה־90 — A __ Z, “__?” – סוף")).toBe("ה־90 — A ― Z, “―?” – סוף");
  expect(spokenClue("__ הלילה")).toBe("(מקום ריק) הלילה");
  for (const text of ["לילה טוב __ __", "הרים __", "___", "__ הלילה", "A __ Z"]) {
    expect(normalizeBlanks(displayClue(text))).toBe(normalizeBlanks(text));
  }
});
