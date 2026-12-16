export interface PoFormat {
  digits: number;
  labels: string[];
  canonicalPrefix: string;
}

export interface FoundPoNumber {
  number: string;
  kind: "labelled" | "bare";
}

type Token = { ws: true } | { ws: false; ch: string };

interface Occurrence {
  pos: number;
  number: string;
  kind: "labelled" | "bare";
}

const CURRENCY = new Set([
  "$",
  String.fromCharCode(0x20ac),
  String.fromCharCode(0x00a3),
]);

// All scanning is a single left-to-right pass with no backtracking: whitespace
// runs are consumed greedily and the next token never matches whitespace.

const SEPARATORS = new Set([
  "#",
  ":",
  "-",
  "/",
  String.fromCharCode(8211),
  String.fromCharCode(8212),
]);

const isWs = (c: string): boolean => /^\s$/.test(c);
const isDigit = (c: string): boolean => c.length === 1 && c >= "0" && c <= "9";
const isLetter = (c: string): boolean => /^[A-Za-z]$/.test(c);
const isWordChar = (c: string): boolean => /^[A-Za-z0-9_]$/.test(c);
const fold = (c: string): string =>
  c.length === 1 && c >= "A" && c <= "Z"
    ? String.fromCharCode(c.charCodeAt(0) + 32)
    : c;

const DIGIT = new RegExp("\\p{Nd}", "u");

function validate(formats: readonly PoFormat[]): void {
  if (formats.length === 0) {
    throw new RangeError("formats must not be empty");
  }
  for (const f of formats) {
    if (!Number.isInteger(f.digits) || f.digits <= 0) {
      throw new RangeError("digits must be a positive integer");
    }
    if (f.labels.length === 0) {
      throw new RangeError("labels must not be empty");
    }
    for (const label of f.labels) {
      if (label.length === 0 || /^\s|\s$/.test(label)) {
        throw new RangeError(
          "a label must not be empty or start or end with whitespace",
        );
      }
    }
    if (f.canonicalPrefix.length === 0) {
      throw new RangeError("canonicalPrefix must not be empty");
    }
    if (DIGIT.test(f.canonicalPrefix)) {
      throw new RangeError("canonicalPrefix must not contain a digit");
    }
  }
}

function tokenize(label: string): Token[] {
  const tokens: Token[] = [];
  for (const ch of label) {
    if (isWs(ch)) {
      const last = tokens[tokens.length - 1];
      if (!last?.ws) tokens.push({ ws: true });
    } else {
      tokens.push({ ws: false, ch: fold(ch) });
    }
  }
  return tokens;
}

function skipWs(text: string, from: number): number {
  let p = from;
  while (isWs(text.charAt(p))) p++;
  return p;
}

/** End index of the label matched at `i`, or -1. */
function matchLabel(text: string, i: number, tokens: Token[]): number {
  if (isWordChar(text.charAt(i - 1))) return -1;
  let p = i;
  for (const tok of tokens) {
    if (tok.ws) {
      if (!isWs(text.charAt(p))) return -1;
      p = skipWs(text, p);
    } else {
      if (fold(text.charAt(p)) !== tok.ch) return -1;
      p++;
    }
  }
  return p;
}

/** End index of an optional "number", "num", "nr" or "no" word (the short ones may end in a dot) at `q`, or -1. */
function matchNoWord(text: string, q: number): number {
  for (const word of ["number", "num", "nr", "no"]) {
    let p = q;
    for (const ch of word) {
      if (fold(text.charAt(p)) !== ch) break;
      p++;
    }
    if (p - q === word.length && !isLetter(text.charAt(p))) {
      return word !== "number" && text.charAt(p) === "." ? p + 1 : p;
    }
  }
  return -1;
}

/** Start of the number that follows a label ending at `p`, or -1. */
function numberAfterLabel(text: string, p: number): number {
  let q = skipWs(text, p);
  const wordEnd = matchNoWord(text, q);
  if (wordEnd >= 0) q = skipWs(text, wordEnd);
  while (SEPARATORS.has(text.charAt(q)) || isWs(text.charAt(q))) q++;
  return isDigit(text.charAt(q)) ? q : -1;
}

function runEnd(text: string, q: number): number {
  let r = q;
  while (isDigit(text.charAt(r))) r++;
  return r;
}

/** The digit run [q, r) is not part of a longer run or a decimal. */
function standalone(text: string, q: number, r: number): boolean {
  if (isDigit(text.charAt(q - 1))) return false;
  if (text.charAt(r) === "." && isDigit(text.charAt(r + 1))) return false;
  if (text.charAt(q - 1) === "." && isDigit(text.charAt(q - 2))) return false;
  return true;
}

function followsCurrency(text: string, q: number): boolean {
  let j = q - 1;
  while (isWs(text.charAt(j))) j--;
  return CURRENCY.has(text.charAt(j));
}

export function findPoNumbers(
  text: string,
  formats: PoFormat[],
): FoundPoNumber[] {
  validate(formats);
  const occurrences: Occurrence[] = [];

  for (const f of formats) {
    const labelTokens = f.labels.map(tokenize);
    for (const tokens of labelTokens) {
      for (let i = 0; i < text.length; i++) {
        const end = matchLabel(text, i, tokens);
        if (end < 0) continue;
        const q = numberAfterLabel(text, end);
        if (q < 0) continue;
        const r = runEnd(text, q);
        if (r - q === f.digits && standalone(text, q, r)) {
          occurrences.push({
            pos: q,
            number: f.canonicalPrefix + text.slice(q, r),
            kind: "labelled",
          });
        }
      }
    }

    let i = 0;
    while (i < text.length) {
      if (!isDigit(text.charAt(i))) {
        i++;
        continue;
      }
      const r = runEnd(text, i);
      if (
        r - i === f.digits &&
        standalone(text, i, r) &&
        !followsCurrency(text, i)
      ) {
        occurrences.push({
          pos: i,
          number: f.canonicalPrefix + text.slice(i, r),
          kind: "bare",
        });
      }
      i = r;
    }
  }

  occurrences.sort((a, b) => a.pos - b.pos);
  const merged = new Map<string, FoundPoNumber>();
  for (const o of occurrences) {
    const existing = merged.get(o.number);
    if (existing === undefined) {
      merged.set(o.number, { number: o.number, kind: o.kind });
    } else if (o.kind === "labelled") {
      existing.kind = "labelled";
    }
  }
  return [...merged.values()];
}
