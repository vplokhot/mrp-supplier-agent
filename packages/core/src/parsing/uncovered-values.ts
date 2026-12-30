import type { PoLine, ReplyExtraction } from "@mrp/schemas";
import { parseDate, toPlantDate } from "./dates.js";
import { parsePrice, parseQuantity } from "./prices-quantities.js";
import {
  parseLineRef,
  type ResolveContext,
  type ResolvedExtraction,
} from "./resolve-fields.js";
import { endsMidToken, normalize, startsMidToken } from "./verify-quotes.js";

// The code backstop for "not stated" field states (R6): lists every price,
// quantity and date-like value in the reply text that nothing accounts for.
// Hand-written linear scanning, no backtracking patterns (C19). Pure
// (invariant 5): the clock and zone come in through the context.

export interface UncoveredValue {
  kind: "number" | "date" | "relative_date" | "number_word";
  source: "newMessage" | "attachmentsText";
  text: string;
}

export interface UncoveredInput {
  texts: { newMessage: string; attachmentsText: string };
  extraction: ReplyExtraction;
  resolved: ResolvedExtraction;
  line: Pick<
    PoLine,
    "quantity" | "unitPrice" | "requestedDate" | "promisedDate"
  >;
  ignoredTexts: string[];
  context: ResolveContext;
}

type Kind = UncoveredValue["kind"];
type Source = UncoveredValue["source"];

interface Span {
  start: number;
  end: number;
  kind: Kind;
}

// --- vocabulary -------------------------------------------------------------

const FULL_MONTHS = new Set([
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
]);
const ABBR_MONTHS = new Set([
  "jan",
  "feb",
  "mar",
  "apr",
  "jun",
  "jul",
  "aug",
  "sep",
  "sept",
  "oct",
  "nov",
  "dec",
]);
const WEEKDAYS = new Set([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
]);
const WEEKDAY_ABBRS = new Set([
  "mon",
  "tue",
  "tues",
  "wed",
  "thu",
  "thur",
  "thurs",
  "fri",
  "sat",
  "sun",
]);
const SIMPLE_RELATIVE = new Set([
  "today",
  "tomorrow",
  "yesterday",
  "tonight",
  "asap",
  "eod",
  "cob",
  "eow",
  "eom",
]);
const PERIODS = new Set(["week", "weekend", "month", "year", "quarter"]);
const OF_PERIODS = new Set(["week", "month", "year", "quarter"]);
const EARLY_PERIODS = new Set(["week", "month", "year"]);
const THIS_WORDS = new Set([
  "this",
  "next",
  "last",
  "coming",
  "following",
  "previous",
  "upcoming",
]);
const END_WORDS = new Set(["end", "beginning", "start", "middle"]);
const EARLY_WORDS = new Set(["early", "mid", "late"]);
const LEADS = new Set(["in", "within", "after"]);
const QUALIFIERS = new Set(["business", "working", "calendar"]);
const COUNT_UNITS = new Set([
  "day",
  "days",
  "week",
  "weeks",
  "month",
  "months",
  "year",
  "years",
  "wk",
  "wks",
]);
const SUFFIX_PHRASES: string[][] = [
  ["from", "now"],
  ["from", "today"],
  ["aro"],
  ["after", "the", "po"],
  ["after", "po"],
  ["after", "the", "order"],
  ["after", "order"],
];
const TENS = new Set([
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
]);
const COMPOUND_UNITS = new Set([
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
]);
const NUMBER_WORDS = new Set([
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  ...TENS,
  "hundred",
  "thousand",
  "million",
  "billion",
  "dozen",
  "half",
  "halves",
]);
const DAY_SUFFIXES = new Set(["st", "nd", "rd", "th"]);
// The words that lead into a covered ordinal day, nearest word first.
const ORDINAL_LEAD_IN = ["the", "of", "instead"];
// --- character helpers ------------------------------------------------------

const DIGIT_RE = /^\p{N}$/u;
const LETTER_RE = /^[\p{L}\p{M}]$/u;
const ASCII_WORD = /^[A-Za-z]+$/;
const WHITESPACE = /^\s$/;

const SPACE = 32;

function isDigitCp(cp: number): boolean {
  if (cp < 128) return cp >= 48 && cp <= 57;
  return DIGIT_RE.test(String.fromCodePoint(cp));
}

function isLetterCp(cp: number): boolean {
  if (cp < 128) return (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122);
  return LETTER_RE.test(String.fromCodePoint(cp));
}

const width = (cp: number): number => (cp > 0xffff ? 2 : 1);

function digitAt(s: string, i: number): boolean {
  const cp = s.codePointAt(i);
  return cp !== undefined && isDigitCp(cp);
}

function letterAt(s: string, i: number): boolean {
  const cp = s.codePointAt(i);
  return cp !== undefined && isLetterCp(cp);
}

function runEnd(s: string, i: number): number {
  let j = i;
  while (j < s.length) {
    const cp = s.codePointAt(j) ?? 0;
    if (!isLetterCp(cp)) break;
    j += width(cp);
  }
  return j;
}

// Lower-cased ASCII word, or "" when the run holds anything else (so that
// look-alike letters such as the Kelvin sign never match).
function lowerWord(s: string, i: number, j: number): string {
  const run = s.slice(i, j);
  return ASCII_WORD.test(run) ? run.toLowerCase() : "";
}

function digitRun(s: string, i: number): { end: number; count: number } {
  let j = i;
  let count = 0;
  while (j < s.length) {
    const cp = s.codePointAt(j) ?? 0;
    if (!isDigitCp(cp)) break;
    j += width(cp);
    count += 1;
  }
  return { end: j, count };
}

function skipSpaces(s: string, i: number): number {
  let j = i;
  while (j < s.length && s.charCodeAt(j) === SPACE) j += 1;
  return j;
}

const isJoiner = (c: string | undefined): boolean => c === "." || c === ",";

// A "." or "," directly followed by a digit at `i`.
const joinerDigitAt = (s: string, i: number): boolean =>
  isJoiner(s[i]) && digitAt(s, i + 1);

// --- token matchers (each returns an end index, or -1) ----------------------

function numberEnd(s: string, i: number): number {
  let q = digitRun(s, i).end;
  while (joinerDigitAt(s, q)) q = digitRun(s, q + 1).end;
  return q;
}

function numericDateEnd(s: string, i: number): number {
  const g1 = digitRun(s, i);
  if (g1.count < 1 || g1.count > 4) return -1;
  const sep = s[g1.end];
  if (sep !== "-" && sep !== "/" && sep !== ".") return -1;
  if (!digitAt(s, g1.end + 1)) return -1;
  const g2 = digitRun(s, g1.end + 1);
  if (g2.count > 2) return -1;
  if (s[g2.end] === sep && digitAt(s, g2.end + 1)) {
    const g3 = digitRun(s, g2.end + 1);
    if (g3.count <= 4) return g3.end;
  }
  return sep === "." ? -1 : g2.end;
}

// A day of month (1-2 digits, optional st/nd/rd/th), not followed by more
// number text.
function dayEnd(s: string, p: number): number {
  const run = digitRun(s, p);
  if (run.count < 1 || run.count > 2) return -1;
  let q = run.end;
  if (letterAt(s, q)) {
    const r = runEnd(s, q);
    if (!DAY_SUFFIXES.has(lowerWord(s, q, r))) return -1;
    q = r;
  }
  return joinerDigitAt(s, q) ? -1 : q;
}

// An optional comma or hyphen between spaces, then a 4-digit (or 2-digit)
// year. Returns the end of the year or -1.
function yearEnd(s: string, p: number, fourOnly: boolean): number {
  let q = skipSpaces(s, p);
  if (s[q] === "," || s[q] === "-") q += 1;
  q = skipSpaces(s, q);
  const run = digitRun(s, q);
  if (run.count !== 4 && (fourOnly || run.count !== 2)) return -1;
  return joinerDigitAt(s, run.end) ? -1 : run.end;
}

// A month name at `p` (any case, abbreviations with an optional full stop).
function monthEnd(s: string, p: number): number {
  if (!letterAt(s, p)) return -1;
  const j = runEnd(s, p);
  const w = lowerWord(s, p, j);
  if (FULL_MONTHS.has(w)) return j;
  if (ABBR_MONTHS.has(w)) return s[j] === "." ? j + 1 : j;
  return -1;
}

function monthWordEnd(s: string, i: number, j: number): number {
  const w = lowerWord(s, i, j);
  if (FULL_MONTHS.has(w)) return j;
  if (ABBR_MONTHS.has(w)) return s[j] === "." ? j + 1 : j;
  return -1;
}

// Month-first forms and a lone month name, from a letter run [i, j).
function monthFirstEnd(s: string, i: number, j: number): number {
  const end = monthWordEnd(s, i, j);
  if (end < 0) return -1;
  const day = dayEnd(s, skipSpaces(s, end));
  if (day >= 0) {
    const year = yearEnd(s, day, false);
    return year >= 0 ? year : day;
  }
  const year = yearEnd(s, end, true);
  if (year >= 0) return year;
  return lowerWord(s, i, j) === "may" ? -1 : end;
}

// Day-first forms from a digit at `i`: "15 March 2027", "15th of March".
function dayFirstEnd(s: string, i: number): number {
  const day = dayEnd(s, i);
  if (day < 0) return -1;
  let p = skipSpaces(s, day);
  if (s[p] === "-") {
    p = skipSpaces(s, p + 1);
  } else if (letterAt(s, p)) {
    const r = runEnd(s, p);
    if (lowerWord(s, p, r) === "of") {
      const k = skipSpaces(s, r);
      if (k === r) return -1;
      p = k;
    }
  }
  const month = monthEnd(s, p);
  if (month < 0) return -1;
  const year = yearEnd(s, month, false);
  return year >= 0 ? year : month;
}

// A number word, or a tens word hyphenated with a unit word (twenty-five).
function numberWordEnd(s: string, p: number): number {
  if (!letterAt(s, p)) return -1;
  const j = runEnd(s, p);
  const w = lowerWord(s, p, j);
  if (!NUMBER_WORDS.has(w)) return -1;
  if (TENS.has(w) && s[j] === "-" && letterAt(s, j + 1)) {
    const k = runEnd(s, j + 1);
    if (COMPOUND_UNITS.has(lowerWord(s, j + 1, k))) return k;
  }
  return j;
}

// Words separated by single or repeated spaces, each a whole word.
function phraseEnd(s: string, pos: number, words: string[]): number {
  let p = pos;
  for (const word of words) {
    const k = skipSpaces(s, p);
    if (k === p || !letterAt(s, k)) return -1;
    const j = runEnd(s, k);
    if (lowerWord(s, k, j) !== word) return -1;
    p = j;
  }
  return p;
}

// "in 2 weeks", "within three business days", "2 weeks ARO", "in a week".
function offsetEnd(s: string, i: number): number {
  let p = i;
  let lead = false;
  if (letterAt(s, p)) {
    const j = runEnd(s, p);
    if (LEADS.has(lowerWord(s, p, j))) {
      lead = true;
      const k = skipSpaces(s, j);
      if (k === j) return -1;
      p = k;
    }
  }
  let q: number;
  if (digitAt(s, p)) {
    q = digitRun(s, p).end;
    if (joinerDigitAt(s, q)) return -1;
  } else if (letterAt(s, p)) {
    q = numberWordEnd(s, p);
    if (q < 0 && lead) {
      const j = runEnd(s, p);
      const w = lowerWord(s, p, j);
      if (w === "a" || w === "an") q = j;
    }
    if (q < 0) return -1;
  } else {
    return -1;
  }
  let r = skipSpaces(s, q);
  if (!letterAt(s, r)) return -1;
  let j = runEnd(s, r);
  if (QUALIFIERS.has(lowerWord(s, r, j))) {
    const k = skipSpaces(s, j);
    if (k === j || !letterAt(s, k)) return -1;
    r = k;
    j = runEnd(s, r);
  }
  if (!COUNT_UNITS.has(lowerWord(s, r, j))) return -1;
  let end = j;
  for (const phrase of SUFFIX_PHRASES) {
    end = Math.max(end, phraseEnd(s, j, phrase));
  }
  return end;
}

// Relative phrases that start with the letter run [i, j).
function relativeWordEnd(s: string, i: number, j: number): number {
  const w = lowerWord(s, i, j);
  if (w === "") return -1;
  let best = -1;
  if (SIMPLE_RELATIVE.has(w) || WEEKDAYS.has(w)) best = j;
  const first = s.charCodeAt(i);
  if (WEEKDAY_ABBRS.has(w) && first >= 65 && first <= 90) best = j;

  const nextWord = (p: number): { w: string; end: number } | null => {
    if (!letterAt(s, p)) return null;
    const e = runEnd(s, p);
    return { w: lowerWord(s, p, e), end: e };
  };

  if (THIS_WORDS.has(w)) {
    const k = skipSpaces(s, j);
    const n = k > j ? nextWord(k) : null;
    if (n !== null && (PERIODS.has(n.w) || WEEKDAYS.has(n.w))) {
      best = Math.max(best, n.end);
    }
  } else if (END_WORDS.has(w)) {
    const of = phraseEnd(s, j, ["of"]);
    if (of >= 0) {
      let k = skipSpaces(s, of);
      if (k > of) {
        const the = phraseEnd(s, of, ["the"]);
        if (the >= 0 && skipSpaces(s, the) > the) k = skipSpaces(s, the);
        const n = nextWord(k);
        if (n !== null && OF_PERIODS.has(n.w)) best = Math.max(best, n.end);
        else {
          const m = monthEnd(s, k);
          if (m >= 0) best = Math.max(best, m);
        }
      }
    }
  } else if (EARLY_WORDS.has(w)) {
    if (s[j] === " " || s[j] === "-") {
      const k = j + 1;
      const n = nextWord(k);
      if (n !== null && EARLY_PERIODS.has(n.w)) best = Math.max(best, n.end);
      else {
        const m = monthEnd(s, k);
        if (m >= 0) best = Math.max(best, m);
      }
    }
  }
  return best;
}

// --- scanning ---------------------------------------------------------------

function pick(candidates: Span[]): Span | null {
  let best: Span | null = null;
  for (const c of candidates) {
    if (c.end > (best?.end ?? -1)) best = c;
  }
  return best;
}

function scanSegment(s: string): Span[] {
  const spans: Span[] = [];
  let i = 0;
  while (i < s.length) {
    const cp = s.codePointAt(i) ?? 0;
    if (isLetterCp(cp)) {
      const j = runEnd(s, i);
      const candidates: Span[] = [];
      const add = (end: number, kind: Kind): void => {
        if (end > i) candidates.push({ start: i, end, kind });
      };
      add(monthFirstEnd(s, i, j), "date");
      add(relativeWordEnd(s, i, j), "relative_date");
      add(offsetEnd(s, i), "relative_date");
      add(numberWordEnd(s, i), "number_word");
      const best = pick(candidates);
      if (best === null) {
        i = j;
      } else {
        spans.push(best);
        i = best.end;
      }
    } else if (isDigitCp(cp)) {
      const candidates: Span[] = [];
      const add = (end: number, kind: Kind): void => {
        if (end > i) candidates.push({ start: i, end, kind });
      };
      add(numericDateEnd(s, i), "date");
      add(dayFirstEnd(s, i), "date");
      add(offsetEnd(s, i), "relative_date");
      add(numberEnd(s, i), "number");
      const best = pick(candidates);
      const chosen = best ?? { start: i, end: i + width(cp), kind: "number" };
      spans.push(chosen);
      i = chosen.end;
    } else {
      i += width(cp);
    }
  }
  return spans;
}

// Only the number words of a segment, for stretches that are otherwise
// ignored (C15, C16).
function scanNumberWords(s: string): Span[] {
  const spans: Span[] = [];
  let i = 0;
  while (i < s.length) {
    const cp = s.codePointAt(i) ?? 0;
    if (isLetterCp(cp)) {
      const end = numberWordEnd(s, i);
      if (end > i) {
        spans.push({ start: i, end, kind: "number_word" });
        i = end;
      } else {
        i = runEnd(s, i);
      }
    } else {
      i += width(cp);
    }
  }
  return spans;
}

// --- quote and ignored-text locations ---------------------------------------

const NOT_VISIBLE = /^[\p{Cf}\s]*$/u;
const LONE_SURROGATE = /\p{Cs}/u;
const FORMAT_CHAR = /^\p{Cf}$/u;

// A quote cleaned the way verifyQuotes cleans it, with everything the search
// needs computed once: the edge characters the mid-token checks look at.
interface PreparedQuote {
  quote: string;
  startEdge: string;
  endEdge: string;
  // KMP prefix table, built on first use and then reused.
  fail: Int32Array | null;
}

function prepareQuote(raw: string): PreparedQuote | null {
  const quote = normalize(raw).trim();
  if (NOT_VISIBLE.test(quote) || LONE_SURROGATE.test(quote)) return null;
  const visible = Array.from(quote).filter((c) => !FORMAT_CHAR.test(c));
  return {
    quote,
    startEdge: visible.slice(0, 2).join(""),
    endEdge: visible.slice(-2).join(""),
    fail: null,
  };
}

// Created per findUncoveredValues call, so the module holds no state.
type QuoteCache = Map<string, PreparedQuote | null>;

function cleanQuote(cache: QuoteCache, raw: string): PreparedQuote | null {
  if (cache.has(raw)) return cache.get(raw) ?? null;
  const prepared = prepareQuote(raw);
  cache.set(raw, prepared);
  return prepared;
}

function prefixTable(quote: string): Int32Array {
  const fail = new Int32Array(quote.length);
  let k = 0;
  for (let i = 1; i < quote.length; i += 1) {
    while (k > 0 && quote.charCodeAt(i) !== quote.charCodeAt(k)) {
      k = fail[k - 1] ?? 0;
    }
    if (quote.charCodeAt(i) === quote.charCodeAt(k)) k += 1;
    fail[i] = k;
  }
  return fail;
}

// Per text: for each period, a stretch [lo, end) in which the text repeats
// with that period and `end` is where it breaks (or the text's end). Quotes
// that share a period then share one scan of the stretch.
type BreakCache = Map<number, [number, number]>;

// The first index j >= from where text[j] differs from text[j - period], or
// the text length.
function periodBreak(
  text: string,
  from: number,
  period: number,
  breaks: BreakCache,
): number {
  const known = breaks.get(period);
  if (known !== undefined && from - period >= known[0] && from <= known[1]) {
    return known[1];
  }
  let j = from;
  while (j < text.length && text.charCodeAt(j) === text.charCodeAt(j - period))
    j += 1;
  breaks.set(period, [from - period, j]);
  return j;
}

// Calls `visit(at, count, step)` for each run of `count` occurrences starting
// at `at`, `step` apart (overlapping occurrences included; count is 1 unless
// the quote repeats itself at least twice over, where a whole run of equally
// spaced occurrences is found by extending along the text's own period).
// Native indexOf only tests presence; the occurrences of a present quote come
// from one linear KMP pass, starting at the first. A quote that cannot overlap
// itself is searched natively, resuming after each occurrence, so no
// character is checked twice.
function forEachRun(
  text: string,
  p: PreparedQuote,
  breaks: BreakCache,
  visit: (at: number, count: number, step: number) => void,
): void {
  const first = text.indexOf(p.quote);
  if (first === -1) return;
  const quote = p.quote;
  const m = quote.length;
  p.fail ??= prefixTable(quote);
  const fail = p.fail;
  const border = fail[m - 1] ?? 0;
  if (border === 0) {
    for (let at = first; at !== -1; at = text.indexOf(quote, at + m)) {
      visit(at, 1, m);
    }
    return;
  }
  const period = m - border;
  const runs = m >= 2 * period;
  let k = 0;
  for (let i = first; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    while (k > 0 && c !== quote.charCodeAt(k)) k = fail[k - 1] ?? 0;
    if (c === quote.charCodeAt(k)) k += 1;
    if (k !== m) continue;
    const at = i - m + 1;
    if (!runs) {
      visit(at, 1, period);
      k = border;
      continue;
    }
    // The text keeps the quote's period past this match: occurrences follow
    // every `period` characters until it breaks at `j`.
    const j = periodBreak(text, i + 1, period, breaks);
    const extra = Math.floor((j - i - 1) / period);
    visit(at, extra + 1, period);
    k = border + (j - i - 1 - extra * period);
    i = j - 1;
  }
}

function forEachOccurrence(
  text: string,
  p: PreparedQuote,
  breaks: BreakCache,
  visit: (at: number) => void,
): void {
  forEachRun(text, p, breaks, (at, count, step) => {
    for (let t = 0; t < count; t += 1) visit(at + t * step);
  });
}

interface Run {
  at: number;
  count: number;
  step: number;
}

// Every occurrence located the way verifyQuotes locates it, as runs of
// occurrences `step` apart, in increasing order. Inside a run the characters
// around the third to the third-from-last occurrence repeat exactly, so one
// mid-token check stands for all of them.
function quoteRuns(
  cache: QuoteCache,
  text: string,
  breaks: BreakCache,
  raw: string,
): Run[] {
  const p = cleanQuote(cache, raw);
  if (p === null) return [];
  const length = p.quote.length;
  const found: Run[] = [];
  const ok = (x: number): boolean =>
    !startsMidToken(text, x, p.startEdge) &&
    !endsMidToken(text, x + length, p.endEdge);
  const single = (at: number, t: number, step: number): void => {
    if (ok(at + t * step)) found.push({ at: at + t * step, count: 1, step });
  };
  forEachRun(text, p, breaks, (at, count, step) => {
    if (count < 5) {
      for (let t = 0; t < count; t += 1) single(at, t, step);
      return;
    }
    single(at, 0, step);
    single(at, 1, step);
    if (ok(at + 2 * step)) {
      found.push({ at: at + 2 * step, count: count - 4, step });
    }
    single(at, count - 2, step);
    single(at, count - 1, step);
  });
  return found;
}

function touchesWordChar(text: string, start: number, end: number): boolean {
  if (start > 0) {
    let k = start - 1;
    const low = text.charCodeAt(k);
    if (low >= 0xdc00 && low <= 0xdfff && k > 0) k -= 1;
    const cp = text.codePointAt(k) ?? 0;
    if (isLetterCp(cp) || isDigitCp(cp)) return true;
  }
  if (end < text.length) {
    const cp = text.codePointAt(end) ?? 0;
    if (isLetterCp(cp) || isDigitCp(cp)) return true;
  }
  return false;
}

// Difference array over one text: marks stretches as they are found, so the
// memory is the text length however many occurrences there are.
function markIgnored(
  cache: QuoteCache,
  breaks: BreakCache,
  text: string,
  raw: string,
  diff: Int32Array,
  lineRef: boolean,
): void {
  const p = cleanQuote(cache, raw);
  if (p === null) return;
  const length = p.quote.length;
  const mark = (from: number, to: number): void => {
    diff[from] = (diff[from] ?? 0) + 1;
    diff[to] = (diff[to] ?? 0) - 1;
  };
  if (lineRef) {
    const { startEdge, endEdge } = p;
    forEachOccurrence(text, p, breaks, (at) => {
      if (
        !startsMidToken(text, at, startEdge) &&
        !endsMidToken(text, at + length, endEdge)
      ) {
        mark(at, at + length);
      }
    });
    return;
  }
  // Inside a run (step at most half the length) the characters around the
  // third to the third-from-last occurrence repeat exactly, so one check
  // stands for all of them and they mark one stretch.
  forEachRun(text, p, breaks, (at, count, step) => {
    const single = (t: number): void => {
      const x = at + t * step;
      if (!touchesWordChar(text, x, x + length)) mark(x, x + length);
    };
    if (count < 5) {
      for (let t = 0; t < count; t += 1) single(t);
      return;
    }
    for (const t of [0, 1, count - 2, count - 1]) single(t);
    const x = at + 2 * step;
    if (!touchesWordChar(text, x, x + length)) {
      mark(x, at + (count - 3) * step + length);
    }
  });
}

// Sorted, merged [start, end) stretches from the difference array. Touching
// stretches merge.
function intervalsFrom(diff: Int32Array): [number, number][] {
  const merged: [number, number][] = [];
  let depth = 0;
  let open = -1;
  for (let i = 0; i < diff.length; i += 1) {
    depth += diff[i] ?? 0;
    if (depth > 0 && open < 0) open = i;
    else if (depth === 0 && open >= 0) {
      merged.push([open, i]);
      open = -1;
    }
  }
  return merged;
}

// --- ordinal day context ----------------------------------------------------

const spaceAt = (s: string, i: number): boolean => WHITESPACE.test(s[i] ?? "");

// The start of the last month name or abbreviation in the text, or -1.
function lastMonthStart(s: string): number {
  let last = -1;
  let i = 0;
  while (i < s.length) {
    const cp = s.codePointAt(i) ?? 0;
    if (isLetterCp(cp)) {
      const j = runEnd(s, i);
      if (monthWordEnd(s, i, j) >= 0) last = i;
      i = j;
    } else {
      i += width(cp);
    }
  }
  return last;
}

// Where the text before "instead of the" ends, when those whole words, with
// whitespace around them, lead into `i`; otherwise -1.
function beforeLeadIn(s: string, i: number): number {
  let p = i;
  for (const word of ORDINAL_LEAD_IN) {
    let end = p;
    while (end > 0 && spaceAt(s, end - 1)) end -= 1;
    const start = end - word.length;
    if (end === p || start < 0 || lowerWord(s, start, end) !== word) return -1;
    if (touchesWordChar(s, start, end)) return -1;
    p = start;
  }
  let end = p;
  while (end > 0 && spaceAt(s, end - 1)) end -= 1;
  return end < p ? end : -1;
}

// The text ends at `i`, or a "." or "," there is followed by whitespace or the
// end; trailing whitespace counts as the end.
function endsClause(s: string, i: number): boolean {
  if (isJoiner(s[i])) return i + 1 === s.length || spaceAt(s, i + 1);
  let j = i;
  while (spaceAt(s, j)) j += 1;
  return j === s.length;
}

// --- coverage ---------------------------------------------------------------

interface CoverGroup {
  runs: Run[];
  length: number;
  covers: (kind: Kind, text: string) => boolean;
  promised: boolean;
}

const memo = <T>(fn: (key: string) => T): ((key: string) => T) => {
  const cache = new Map<string, T>();
  return (key) => {
    if (cache.has(key)) return cache.get(key) as T;
    const value = fn(key);
    cache.set(key, value);
    return value;
  };
};

// C15, C16: a date or relative date only partly inside an ignored stretch is
// reported whole. Found on an unsplit scan; the split tokens it overlaps go.
function withPartialDates(
  text: string,
  ignored: [number, number][],
  split: Span[],
): Span[] {
  const partial: Span[] = [];
  let r = 0;
  for (const span of scanSegment(text)) {
    if (span.kind !== "date" && span.kind !== "relative_date") continue;
    while (r < ignored.length && (ignored[r]?.[1] ?? 0) <= span.start) r += 1;
    const first = ignored[r];
    if (first === undefined || first[0] >= span.end) continue;
    // Overlaps the stretch `first`; partly inside unless wholly within it.
    if (span.start >= first[0] && span.end <= first[1]) continue;
    partial.push(span);
  }
  if (partial.length === 0) return split;
  const kept: Span[] = [];
  let q = 0;
  // A split token wholly inside a reported date is dropped; one that runs past
  // the date's end is rescanned from that end, so later values survive.
  const pending: Span[] = [];
  for (let n = split.length - 1; n >= 0; n -= 1) {
    const span = split[n];
    if (span !== undefined) pending.push(span);
  }
  for (let span = pending.pop(); span !== undefined; span = pending.pop()) {
    while (q < partial.length && (partial[q]?.end ?? 0) <= span.start) q += 1;
    const p = partial[q];
    if (p === undefined || p.start >= span.end) {
      kept.push(span);
      continue;
    }
    if (span.start < p.start) {
      for (const h of scanSegment(text.slice(span.start, p.start))) {
        kept.push({
          start: h.start + span.start,
          end: h.end + span.start,
          kind: h.kind,
        });
      }
    }
    if (span.end <= p.end) continue;
    const rest = scanSegment(text.slice(p.end, span.end));
    for (let n = rest.length - 1; n >= 0; n -= 1) {
      const r = rest[n];
      if (r === undefined) continue;
      pending.push({
        start: r.start + p.end,
        end: r.end + p.end,
        kind: r.kind,
      });
    }
  }
  return [...kept, ...partial].sort((a, b) => a.start - b.start);
}

function insideGroup(group: CoverGroup, span: Span): boolean {
  let lo = 0;
  let hi = group.runs.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((group.runs[mid]?.at ?? 0) <= span.start) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const run = group.runs[found];
  if (run === undefined) return false;
  const t = Math.min(
    run.count - 1,
    Math.floor((span.start - run.at) / run.step),
  );
  return span.end <= run.at + t * run.step + group.length;
}

export function findUncoveredValues(input: UncoveredInput): UncoveredValue[] {
  const { texts, extraction, resolved, line, ignoredTexts, context } = input;
  // C17: throws RangeError on a bad sentAt or timeZone, even for empty texts.
  toPlantDate(context.sentAt, context.timeZone);

  const quoteCache: QuoteCache = new Map();
  const parsedQuantity = memo((t) => parseQuantity(t, context.uomAliases));
  const parsedPrice = memo((t) => parsePrice(t));
  const parsedDate = memo((t) =>
    parseDate(t, context.sentAt, context.timeZone),
  );

  const lineTotal = Math.round(line.quantity * line.unitPrice);
  const isQuantity = (t: string, value: number): boolean => {
    const p = parsedQuantity(t);
    return p.status === "resolved" && p.value === value;
  };
  const isPrice = (t: string, cents: number): boolean => {
    const p = parsedPrice(t);
    return p.status === "resolved" && p.cents === cents;
  };
  const isDate = (t: string, date: string | null): boolean => {
    if (date === null) return false;
    const p = parsedDate(t);
    return p.status === "resolved" && p.date === date;
  };

  // A day of month with an ordinal suffix is covered only as the old date in
  // "<new date> instead of the 10th": it is the day of the current promised
  // date, the new date is the resolved promised date, differs from the current
  // one and is covered by its quote, the ordinal ends its clause, and no month
  // is named later in the text.
  const currentDate = line.promisedDate ?? line.requestedDate;
  const currentDay = Number(currentDate.slice(8, 10));
  const ordinalDayCovered = (
    text: string,
    span: Span,
    lastMonth: number,
    promisedDateEnds: Set<number>,
  ): boolean => {
    const stated = resolved.promisedDate;
    if (stated.state !== "resolved" || stated.value === currentDate) {
      return false;
    }
    const digits = text.slice(span.start, span.end);
    if (digits.length > 2 || Number(digits) !== currentDay) return false;
    if (!letterAt(text, span.end)) return false;
    const suffixEnd = runEnd(text, span.end);
    return (
      DAY_SUFFIXES.has(lowerWord(text, span.end, suffixEnd)) &&
      lastMonth < suffixEnd &&
      endsClause(text, suffixEnd) &&
      promisedDateEnds.has(beforeLeadIn(text, span.start))
    );
  };

  const coveredByLine = memo((key: string): boolean => {
    const kind = key.charAt(0);
    const t = key.slice(1);
    if (kind === "n") {
      return (
        isQuantity(t, line.quantity) ||
        isPrice(t, line.unitPrice) ||
        isPrice(t, lineTotal)
      );
    }
    return isDate(t, line.requestedDate) || isDate(t, line.promisedDate);
  });

  // Field quotes that cover tokens of one type, with the value they must give.
  interface Owner {
    quote: string;
    covers: (kind: Kind, text: string) => boolean;
    // True for the promised date field's own quotes.
    promised?: boolean;
  }
  const owners: Owner[] = [];
  const quantityOwner = (quote: string, value: number): void => {
    owners.push({
      quote,
      covers: (kind, t) => kind === "number" && isQuantity(t, value),
    });
  };
  const priceOwner = (quote: string, cents: number): void => {
    owners.push({
      quote,
      covers: (kind, t) => kind === "number" && isPrice(t, cents),
    });
  };
  const dateOwner = (quote: string, date: string, promised = false): void => {
    owners.push({
      quote,
      promised,
      covers: (kind, t) =>
        (kind === "date" || kind === "relative_date") && isDate(t, date),
    });
  };

  if (resolved.quantity.state === "resolved") {
    for (const q of extraction.quantity.quotes)
      quantityOwner(q, resolved.quantity.value);
  }
  if (resolved.unitPrice.state === "resolved") {
    const cents = resolved.unitPrice.value;
    for (const field of [
      extraction.unitPrice,
      extraction.currency,
      extraction.priceBasis,
    ]) {
      for (const q of field.quotes) priceOwner(q, cents);
    }
  }
  const resolvedDate = (
    field: ReplyExtraction["promisedDate"],
    parsed: ResolvedExtraction["promisedDate"],
    promised = false,
  ): void => {
    if (parsed.state !== "resolved") return;
    for (const q of field.quotes) dateOwner(q, parsed.value, promised);
  };
  resolvedDate(extraction.promisedDate, resolved.promisedDate, true);
  resolvedDate(extraction.shipDate, resolved.shipDate);
  extraction.deliverySplits.forEach((split, i) => {
    const parsed = resolved.deliverySplits[i];
    if (parsed === undefined) return;
    if (split.quantity !== null && parsed.quantity?.state === "resolved") {
      quantityOwner(split.quantity, parsed.quantity.value);
    }
    if (split.date !== null && parsed.date?.state === "resolved") {
      dateOwner(split.date, parsed.date.value);
    }
  });

  // C15: a lineRef quote is ignored only if it parses as a line reference.
  const lineRefQuotes = extraction.lineRef.quotes.filter(
    (q) => parseLineRef(q).status === "resolved",
  );
  const ignoredQuotes = ignoredTexts;

  const result: UncoveredValue[] = [];
  const sources: [Source, string][] = [
    ["newMessage", texts.newMessage],
    ["attachmentsText", texts.attachmentsText],
  ];
  for (const [source, raw] of sources) {
    const text = normalize(raw);
    const breaks: BreakCache = new Map();

    // C15, C16: ignored stretches separate tokens and hide all but number words.
    const diff = new Int32Array(text.length + 1);
    for (const q of new Set(lineRefQuotes)) {
      markIgnored(quoteCache, breaks, text, q, diff, true);
    }
    for (const q of new Set(ignoredQuotes)) {
      markIgnored(quoteCache, breaks, text, q, diff, false);
    }
    const ignored = intervalsFrom(diff);

    const spans: Span[] = [];
    let from = 0;
    const scan = (
      start: number,
      end: number,
      scanner: (s: string) => Span[] = scanSegment,
    ): void => {
      if (end <= start) return;
      for (const span of scanner(text.slice(start, end))) {
        spans.push({
          start: span.start + start,
          end: span.end + start,
          kind: span.kind,
        });
      }
    };
    for (const [start, end] of ignored) {
      scan(from, start);
      scan(start, end, scanNumberWords);
      from = end;
    }
    scan(from, text.length);
    if (ignored.length > 0) {
      spans.splice(0, spans.length, ...withPartialDates(text, ignored, spans));
    }
    if (spans.length === 0) continue;

    const groups: CoverGroup[] = [];
    const found = new Map<string, Run[]>();
    for (const owner of owners) {
      let runs = found.get(owner.quote);
      if (runs === undefined) {
        runs = quoteRuns(quoteCache, text, breaks, owner.quote);
        found.set(owner.quote, runs);
      }
      const length = cleanQuote(quoteCache, owner.quote)?.quote.length ?? 0;
      if (runs.length > 0) {
        groups.push({
          runs,
          length,
          covers: owner.covers,
          promised: owner.promised ?? false,
        });
      }
    }

    const lastMonth = lastMonthStart(text);
    const fittingByToken = new Map<string, CoverGroup[]>();
    // Where each date covered by a promised date quote ends; spans come in
    // order, so a date is recorded before the ordinal that follows it.
    const promisedDateEnds = new Set<number>();
    for (const span of spans) {
      const value = text.slice(span.start, span.end);
      if (span.kind !== "number_word") {
        const key = (span.kind === "number" ? "n" : "d") + value;
        // Only the groups whose owner value fits this token are searched.
        let fitting = fittingByToken.get(span.kind + value);
        if (fitting === undefined) {
          fitting = groups.filter((g) => g.covers(span.kind, value));
          fittingByToken.set(span.kind + value, fitting);
        }
        const covering = fitting.filter((g) => insideGroup(g, span));
        if (covering.some((g) => g.promised)) promisedDateEnds.add(span.end);
        if (covering.length > 0) continue;
        if (coveredByLine(key)) continue;
        if (
          span.kind === "number" &&
          ordinalDayCovered(text, span, lastMonth, promisedDateEnds)
        ) {
          continue;
        }
      }
      result.push({ kind: span.kind, source, text: value });
    }
  }
  return result;
}
