import { describe, expect, it } from "vitest";
import { normalizeUom, type UomAliases } from "./normalize-uom.js";

// Core has no default table (C11), so every test passes its own MVP-style one.
// Keys are lowercase alias spellings; canonical codes map to themselves.
const mvpAliases: UomAliases = {
  pcs: "EA",
  ea: "EA",
  each: "EA",
  m: "M",
  meter: "M",
  meters: "M",
  metre: "M",
  metres: "M",
  kg: "KG",
  kgs: "KG",
  kilogram: "KG",
  kilograms: "KG",
};

describe("normalizeUom", () => {
  it.each([
    ["C1", "pcs", "EA"],
    ["C1", "ea", "EA"],
    ["C1", "each", "EA"],
    ["C2", "m", "M"],
    ["C2", "meter", "M"],
    ["C2", "meters", "M"],
    ["C2", "metre", "M"],
    ["C2", "metres", "M"],
    ["C3", "kg", "KG"],
    ["C3", "kgs", "KG"],
    ["C3", "kilogram", "KG"],
    ["C3", "kilograms", "KG"],
  ])("%s: maps %j to %s", (_id, input, expected) => {
    expect(normalizeUom(input, mvpAliases)).toBe(expected);
  });

  it.each([
    ["C4", "EA"],
    ["C4", "M"],
    ["C4", "KG"],
  ])("%s: canonical code %s maps to itself", (_id, code) => {
    expect(normalizeUom(code, mvpAliases)).toBe(code);
  });

  it.each([
    ["PCS", "EA"],
    ["Pcs", "EA"],
    ["Each", "EA"],
    ["EACH", "EA"],
    ["Meters", "M"],
    ["METRES", "M"],
    ["KG", "KG"],
    ["Kilograms", "KG"],
  ])("C5: case-insensitive, %j gives %s", (input, expected) => {
    expect(normalizeUom(input, mvpAliases)).toBe(expected);
  });

  it.each([
    ["  pcs ", "EA"],
    ["pcs ", "EA"],
    [" pcs", "EA"],
    ["\teach\n", "EA"],
    ["  Metres  ", "M"],
    [" KG ", "KG"],
  ])("C6: trims whitespace, %j gives %s", (input, expected) => {
    expect(normalizeUom(input, mvpAliases)).toBe(expected);
  });

  it.each(["lb", "box", "ft", "pcs/box", "g", "pc", "dozen", "LB", "Box"])(
    "C7 (R9): unknown spelling %j returns null",
    (input) => {
      expect(normalizeUom(input, mvpAliases)).toBeNull();
    },
  );

  it.each([
    "constructor",
    "toString",
    "__proto__",
    "hasOwnProperty",
    "valueOf",
  ])("C7 (R9): inherited object property name %j is not an alias", (input) => {
    expect(normalizeUom(input, mvpAliases)).toBeNull();
  });

  it.each([
    ["empty", ""],
    ["space", " "],
    ["spaces", "     "],
    ["tab and newline", "\t\n"],
  ])("C8: %s string returns null", (_label, input) => {
    expect(normalizeUom(input, mvpAliases)).toBeNull();
  });

  it("C8: empty string returns null even if the table has an empty key", () => {
    expect(normalizeUom("", { "": "EA" })).toBeNull();
    expect(normalizeUom("   ", { "": "EA" })).toBeNull();
  });

  it.each([
    "kgx",
    "xkg",
    "each of 5",
    "5 each",
    "p cs",
    "pc s",
    "pcs.",
    "kg.",
    "pcs kg",
    "e a",
    "meterss",
    "kilo grams",
    "mm",
    "eaches",
  ])("C9: near-miss %j returns null (whole-string match only)", (input) => {
    expect(normalizeUom(input, mvpAliases)).toBeNull();
  });

  it("C10: same input twice gives identical results", () => {
    for (const input of ["pcs", " Each ", "KG", "lb", ""]) {
      expect(normalizeUom(input, mvpAliases)).toBe(
        normalizeUom(input, mvpAliases),
      );
    }
  });

  it("C10: does not mutate the alias table or depend on prior calls", () => {
    const table: UomAliases = Object.freeze({ ...mvpAliases });
    const snapshot = JSON.stringify(table);
    expect(normalizeUom("lb", table)).toBeNull();
    expect(normalizeUom("pcs", table)).toBe("EA");
    expect(normalizeUom("lb", table)).toBeNull();
    expect(JSON.stringify(table)).toBe(snapshot);
  });

  it("C11: a table without pcs returns null for pcs", () => {
    const noPcs: UomAliases = { ea: "EA", each: "EA", m: "M", kg: "KG" };
    expect(normalizeUom("pcs", noPcs)).toBeNull();
    expect(normalizeUom("each", noPcs)).toBe("EA");
  });

  it("C11: a made-up alias in a custom table works", () => {
    const custom: UomAliases = { stk: "EA", mtr: "M" };
    expect(normalizeUom("stk", custom)).toBe("EA");
    expect(normalizeUom(" STK ", custom)).toBe("EA");
    expect(normalizeUom("mtr", custom)).toBe("M");
  });

  it("C11: nothing outside the table matches, not even canonical codes", () => {
    const custom: UomAliases = { stk: "EA" };
    for (const input of [
      "pcs",
      "ea",
      "each",
      "EA",
      "M",
      "KG",
      "kg",
      "meters",
    ]) {
      expect(normalizeUom(input, custom)).toBeNull();
    }
  });

  it("C11: an empty table returns null for everything", () => {
    for (const input of ["pcs", "EA", "kg", "m", ""]) {
      expect(normalizeUom(input, {})).toBeNull();
    }
  });

  it("C11: the same spelling maps per the table passed in", () => {
    // The table is the only source of meaning; core applies no built-in unit
    // semantics.
    expect(normalizeUom("pcs", { pcs: "KG" })).toBe("KG");
    expect(normalizeUom("pcs", { pcs: "EA" })).toBe("EA");
  });

  // Non-ASCII input must never match, even where a lowercase fold or trim
  // would land on a table key. Escapes keep the offending characters visible.
  it.each([
    ["Kelvin sign + g (lowercases to kg)", "\u212Ag"],
    ["Kelvin sign + ilograms (lowercases to kilograms)", "\u212Ailograms"],
    ["Kelvin sign + g with padding", "  \u212Ag  "],
    ["non-ASCII letter suffix", "pcs\u00E9"],
    ["non-ASCII letter prefix", "\u00E9a"],
    ["non-breaking space before", "\u00A0pcs"],
    ["non-breaking space after", "pcs\u00A0"],
    ["non-breaking space both sides", "\u00A0each\u00A0"],
    ["full-width kg", "\uFF4B\uFF47"],
    ["full-width capital KG", "\uFF2B\uFF27"],
    ["zero-width space inside", "k\u200Bg"],
    ["zero-width space after", "kg\u200B"],
    ["long s", "pc\u017F"],
    ["Cyrillic lookalike e", "\u0435a"],
    ["ideographic space", "\u3000m"],
    ["astral mathematical bold k + g", "\u{1D424}g"],
    ["astral emoji suffix", "kg\u{1F600}"],
  ])("C12: non-ASCII %s returns null", (_label, input) => {
    expect(normalizeUom(input, mvpAliases)).toBeNull();
  });

  it("C12: Kelvin sign + g returns null against a table containing kg", () => {
    expect(normalizeUom("\u212Ag", { kg: "KG" })).toBeNull();
    expect(normalizeUom("kg", { kg: "KG" })).toBe("KG");
  });

  it.each<[string, UomAliases]>([
    ["pcs\u00E9", { "pcs\u00E9": "EA" }],
    ["\u00E9a", { "\u00E9a": "EA" }],
    ["\u00A0pcs", { "\u00A0pcs": "EA", pcs: "EA" }],
    ["\uFF4B\uFF47", { "\uFF4B\uFF47": "KG", kg: "KG" }],
    ["\u212Ag", { "\u212Ag": "KG", kg: "KG" }],
    ["\u{1D424}g", { "\u{1D424}g": "KG", kg: "KG" }],
    ["kg\u{1F600}", { "kg\u{1F600}": "KG", kg: "KG" }],
  ])(
    "C12: non-ASCII %j returns null even if the table has that key",
    (input, table) => {
      expect(normalizeUom(input, table)).toBeNull();
    },
  );
});
