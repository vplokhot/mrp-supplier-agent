import type { UomCode } from "@mrp/schemas";
import { normalizeUom, type UomAliases } from "./normalize-uom.js";

// Allowlist parsers for the text the agent quoted for a price, currency,
// price basis or quantity. The number is read first; whatever is left must
// consist of allowed tokens, otherwise the quote is ambiguous. All functions
// are pure (invariant 5). Money is computed with integer arithmetic only.

export type NumberAmbiguity =
  | "no_number"
  | "multiple_numbers"
  | "bad_number_format"
  | "negative"
  | "too_large"
  | "unrecognized_text";

export type PriceAmbiguity =
  NumberAmbiguity | "below_one_cent" | "fractional_cents";
export type QuantityAmbiguity = NumberAmbiguity | "zero";

export type PriceParse =
  | { status: "resolved"; cents: number }
  | { status: "ambiguous"; reason: PriceAmbiguity };

export type CurrencyParse =
  | { status: "resolved"; currency: string }
  | { status: "none" }
  | {
      status: "ambiguous";
      reason:
        "bare_symbol" | "conflict" | "unknown_symbol" | "unrecognized_text";
    };

export type PriceBasisParse =
  | { status: "resolved"; uom: UomCode | null }
  | {
      status: "ambiguous";
      reason:
        "not_per_unit" | "unknown_unit" | "no_basis" | "unrecognized_text";
    };

export type UnitMention =
  | { kind: "none" }
  | { kind: "known"; uom: UomCode }
  | { kind: "unknown"; text: string };

export type QuantityParse =
  | { status: "resolved"; value: number; unit: UnitMention }
  | { status: "ambiguous"; reason: QuantityAmbiguity };

// Regexes below use the `i` flag without the `u` flag on purpose: in that
// mode non-ASCII characters (for example the Kelvin sign) never match ASCII
// letters.

// A run of digits and the separators that may sit between digit groups, or a
// number that starts with a decimal point (".50").
// Separators are written as escaped code points so they stay visible:
// apostrophe, U+2019, U+00A0, U+2009 and the ASCII space.
const NUMBER_RUN = new RegExp(
  "\\d[\\d.,'\\u2019\\u00A0\\u2009 ]*\\d|\\d|\\.\\d+",
  "g",
);
// "." is the decimal mark; "," groups thousands in groups of exactly three.
const NUMBER_FORMAT = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$|^\.\d+$/;
const TRAILING_PUNCTUATION = /[.,;:\s]+$/;
// ASCII hyphen-minus and U+2212 (minus sign).
const MINUS = new RegExp("[-\\u2212]");

type NumberScan =
  | { ok: true; digits: string; before: string; after: string }
  | { ok: false; reason: NumberAmbiguity };

const fail = (reason: NumberAmbiguity): NumberScan => ({ ok: false, reason });

function scanNumber(text: string): NumberScan {
  // Non-ASCII digits (fullwidth, Arabic-Indic, superscripts, fractions) and
  // exponent notation are never read.
  if (/(?![0-9])\p{N}/u.test(text) || /\de[+-]?\d/i.test(text)) {
    return fail("unrecognized_text");
  }
  const runs = [...text.matchAll(NUMBER_RUN)];
  const first = runs[0];
  if (first === undefined) return fail("no_number");
  const start = first.index;
  const end = start + first[0].length;
  const second = runs[1];
  if (second !== undefined) {
    // "12.50 or 13.00", "500-600": two numbers. More than one word between
    // them ("500 pcs of 12345") is extra text instead.
    const gap = text.slice(end, second.index);
    const words = gap.match(/[a-z]+/gi) ?? [];
    return fail(words.length > 1 ? "unrecognized_text" : "multiple_numbers");
  }
  const before = text.slice(0, start);
  const after = text.slice(end);
  if (MINUS.test(before) || (before.includes("(") && after.includes(")"))) {
    return fail("negative");
  }
  if (!NUMBER_FORMAT.test(first[0])) return fail("bad_number_format");
  return { ok: true, digits: first[0].replace(/,/g, ""), before, after };
}

// ---------------------------------------------------------------------------
// Price (R7)
// ---------------------------------------------------------------------------

// A basis phrase: "per 100", "/1000", "per 1 kg", "per box", "/ea", or a bare
// "each" / "ea". Groups: 1 count, 2 unit word after count, 3 unit word,
// 4 bare each/ea.
const BASIS_PHRASE =
  /(?:\bper\b|\/)\s*(?:(\d+(?:,\d{3})*)\s*([a-z]+)?|([a-z]+))|\b(each|ea)\b/i;
// Euro sign U+20AC and pound sign U+00A3 are written as escapes.
const CURRENCY_MARKERS = new RegExp(
  "\\b(?:ca|c|us)\\$|\\b(?:cad|usd|eur|gbp)\\b|[$\\u20AC\\u00A3]",
  "gi",
);
const FILLER = /\b(?:unit price|price|is|now|at|of|new)\b/gi;

function centsFromDigits(digits: string): PriceParse {
  const [whole = "", fraction = ""] = digits.split(".");
  const centsPart = fraction.slice(0, 2).padEnd(2, "0");
  const cents = (whole + centsPart).replace(/^0+/, "");
  if (cents === "") return { status: "ambiguous", reason: "below_one_cent" };
  if (/[1-9]/.test(fraction.slice(2))) {
    return { status: "ambiguous", reason: "fractional_cents" };
  }
  if (cents.length > 16 || Number(cents) > Number.MAX_SAFE_INTEGER) {
    return { status: "ambiguous", reason: "too_large" };
  }
  return { status: "resolved", cents: Number(cents) };
}

export function parsePrice(quote: string): PriceParse {
  const text = quote.trim().replace(TRAILING_PUNCTUATION, "");
  // An integer directly followed by "/digit" is a fraction ("1/2"), not a
  // basis phrase like "12.50/1000".
  if (/(?<![\d.,])\d+\/\d/.test(text)) {
    return { status: "ambiguous", reason: "multiple_numbers" };
  }
  // R1-3: a basis phrase before the number is extra text.
  const phrase = BASIS_PHRASE.exec(text);
  if (phrase !== null && !/\d/.test(text.slice(0, phrase.index))) {
    return { status: "ambiguous", reason: "unrecognized_text" };
  }
  const scan = scanNumber(text.replace(BASIS_PHRASE, " "));
  if (!scan.ok) return { status: "ambiguous", reason: scan.reason };
  const rest = `${scan.before} ${scan.after}`
    .replace(CURRENCY_MARKERS, " ")
    .replace(FILLER, " ");
  if (rest.trim() !== "") {
    return { status: "ambiguous", reason: "unrecognized_text" };
  }
  return centsFromDigits(scan.digits);
}

// ---------------------------------------------------------------------------
// Currency (R7)
// ---------------------------------------------------------------------------

const NAMED_CODES = new Map([
  ["cad", "CAD"],
  ["usd", "USD"],
  ["eur", "EUR"],
  ["gbp", "GBP"],
]);
const DOLLAR_PREFIXES = new Map([
  ["ca", "CAD"],
  ["c", "CAD"],
  ["us", "USD"],
]);
// Three-letter capital words that are not currency codes: allowlist words and
// common tax or terms abbreviations.
const NOT_CODES = new Set([
  "per",
  "new",
  "now",
  "net",
  "not",
  "gst",
  "hst",
  "pst",
  "qst",
  "vat",
  "tax",
  "tbc",
  "fob",
  "exw",
]);
// R4-1: a basis phrase after the number. "per" / "/" / "each" / "ea" always
// go; the count and the word after them go only when the word is on the fixed
// unit-word list (any case). Any other word stays in the text and is read by
// the normal allowlist rules, so a basis phrase cannot hide a currency.
const UNIT_WORDS =
  "ea|each|pcs|pc|pieces|piece|units|unit|kgs|kg|kilograms|kilogram|meters|meter|metres|metre|m|box|pallet|pair|dozen|hundred|thousand|gross";
const CURRENCY_BASIS = new RegExp(
  `(?:\\bper\\b|/)\\s*(?:\\d[\\d,]*\\s*)?(?:(?:${UNIT_WORDS})\\b(?!\\$))?|\\b(?:each|ea)\\b`,
  "gi",
);
// Any currency symbol (Unicode category Sc).
const CURRENCY_SYMBOL = new RegExp("\\p{Sc}", "gu");
const NUMBERS = /\d+(?:[.,]\d+)*|\.\d+/g;

function codeOfWord(word: string): string | undefined {
  const lower = word.toLowerCase();
  const named = NAMED_CODES.get(lower);
  if (named !== undefined) return named;
  if (/^[A-Z]{3}$/.test(word) && !NOT_CODES.has(lower)) return word;
  return undefined;
}

export function parseCurrency(quote: string): CurrencyParse {
  const text = quote.trim();
  // A basis phrase is allowed only after the first number.
  const numberAt = text.search(/\.?\d/);
  const head = numberAt < 0 ? text : text.slice(0, numberAt);
  const tail =
    numberAt < 0 ? "" : text.slice(numberAt).replace(CURRENCY_BASIS, " ");
  const codes = new Set<string>();
  const flags = { bareDollar: false, unknownSymbol: false };
  const rest = `${head}${tail}`
    .replace(FILLER, " ")
    .replace(
      /([A-Za-z]+)(\$?)/g,
      (m, word: string, dollar: string, at: number, whole: string) => {
        // R2-2: a marker glued to a digit is not a marker.
        if (dollar === "$" && /\d/.test(whole.charAt(at - 1))) return m;
        const code =
          dollar === "$"
            ? (DOLLAR_PREFIXES.get(word.toLowerCase()) ?? codeOfWord(word))
            : codeOfWord(word);
        if (code !== undefined) codes.add(code);
        else if (dollar === "$") flags.unknownSymbol = true;
        else return m;
        return " ";
      },
    )
    .replace(CURRENCY_SYMBOL, (symbol) => {
      if (symbol === "$") flags.bareDollar = true;
      else if (symbol === "\u20AC") codes.add("EUR");
      else if (symbol === "\u00A3") codes.add("GBP");
      else flags.unknownSymbol = true;
      return " ";
    })
    .replace(NUMBERS, " ")
    .replace(/[.,;:\s]/g, "");
  if (flags.unknownSymbol)
    return { status: "ambiguous", reason: "unknown_symbol" };
  if (codes.size > 1) return { status: "ambiguous", reason: "conflict" };
  if (rest !== "") return { status: "ambiguous", reason: "unrecognized_text" };
  const [only] = codes;
  if (only !== undefined) return { status: "resolved", currency: only };
  if (flags.bareDollar) return { status: "ambiguous", reason: "bare_symbol" };
  return { status: "none" };
}

// ---------------------------------------------------------------------------
// Price basis (R6 field level)
// ---------------------------------------------------------------------------

const COLLECTIVE_WORDS = new Set([
  "hundred",
  "thousand",
  "dozen",
  "pair",
  "gross",
]);
const ANY_NUMBER = /\d[\d.,]*|\.\d+/g;

export function parsePriceBasis(
  quote: string,
  aliases: UomAliases,
): PriceBasisParse {
  const text = quote.trim().replace(TRAILING_PUNCTUATION, "");
  const phrase = BASIS_PHRASE.exec(text);
  if (phrase === null) return { status: "ambiguous", reason: "no_basis" };

  const head = text.slice(0, phrase.index);
  const tail = text.slice(phrase.index + phrase[0].length);
  const stripped = `${head} | ${tail}`
    .replace(CURRENCY_MARKERS, " ")
    .replace(FILLER, " ");
  const leftover = stripped.replace(ANY_NUMBER, " ").replace(/[.,;:|\s]/g, "");
  if (leftover !== "") {
    return { status: "ambiguous", reason: "unrecognized_text" };
  }
  // R1-2: a digit glued to the unit word ("m2").
  if (/^\d/.test(tail)) {
    return { status: "ambiguous", reason: "unrecognized_text" };
  }
  // R1-1: one price number may come before the phrase; any number after it,
  // or a second one before it, is extra. A bare 1 is unrecognized text, any
  // other number means the price is not per one unit.
  const [headPart = "", tailPart = ""] = stripped.split("|");
  const headNumbers = headPart.match(ANY_NUMBER) ?? [];
  const extra = [
    ...headNumbers.slice(1),
    ...(tailPart.match(ANY_NUMBER) ?? []),
  ];
  if (extra.length > 0) {
    const allOne = extra.every((n) => n.replace(/[.,]+$/, "") === "1");
    return {
      status: "ambiguous",
      reason: allOne ? "unrecognized_text" : "not_per_unit",
    };
  }

  const count =
    phrase[1] === undefined ? undefined : Number(phrase[1].replace(/,/g, ""));
  const word = (phrase[2] ?? phrase[3] ?? phrase[4])?.toLowerCase();
  if (word === undefined) {
    // "per 100" is a count of units; a bare "per 1" is not understood.
    return {
      status: "ambiguous",
      reason: count === 1 ? "unknown_unit" : "not_per_unit",
    };
  }
  if (COLLECTIVE_WORDS.has(word) || (count !== undefined && count !== 1)) {
    return { status: "ambiguous", reason: "not_per_unit" };
  }
  if (word === "unit") return { status: "resolved", uom: null };
  const uom = normalizeUom(word, aliases);
  if (uom === null) return { status: "ambiguous", reason: "unknown_unit" };
  return { status: "resolved", uom };
}

// ---------------------------------------------------------------------------
// Quantity (R8, R9)
// ---------------------------------------------------------------------------

const QUANTITY_LABEL = /^\s*(?:(?:qty|quantity)\s*:?\s*)?$/i;
const QUANTITY_UNIT = /^\s*([a-z][a-z/]*)?\s*$/i;
const MAX_QUANTITY = 1e12;
const MAX_SIGNIFICANT_DIGITS = 15;

function significantDigits(digits: string): number {
  const [whole = "", fraction = ""] = digits.split(".");
  return (whole + fraction.replace(/0+$/, "")).replace(/^0+/, "").length;
}

export function parseQuantity(
  quote: string,
  aliases: UomAliases,
): QuantityParse {
  const text = quote.trim().replace(TRAILING_PUNCTUATION, "");
  const scan = scanNumber(text);
  if (!scan.ok) return { status: "ambiguous", reason: scan.reason };
  const unitMatch = QUANTITY_UNIT.exec(scan.after);
  if (!QUANTITY_LABEL.test(scan.before) || unitMatch === null) {
    return { status: "ambiguous", reason: "unrecognized_text" };
  }
  const value = Number(scan.digits);
  if (value === 0) return { status: "ambiguous", reason: "zero" };
  if (value >= MAX_QUANTITY) {
    return { status: "ambiguous", reason: "too_large" };
  }
  // R1-7: "1.000" may be European thousands grouping. R1-5: more than 15
  // significant digits cannot be held exactly.
  if (
    /^\d{1,3}\.\d{3}$/.test(scan.digits) ||
    significantDigits(scan.digits) > MAX_SIGNIFICANT_DIGITS
  ) {
    return { status: "ambiguous", reason: "bad_number_format" };
  }
  const word = unitMatch[1];
  if (word === undefined) {
    return { status: "resolved", value, unit: { kind: "none" } };
  }
  const uom = normalizeUom(word, aliases);
  const unit: UnitMention =
    uom === null ? { kind: "unknown", text: word } : { kind: "known", uom };
  return { status: "resolved", value, unit };
}
