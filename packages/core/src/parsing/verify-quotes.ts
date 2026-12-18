import type { ReplyExtraction } from "@mrp/schemas";

export interface QuoteSource {
  subject: string | null;
  newMessage: string;
  attachmentsText: string;
}

export type QuoteFailureReason = "not_found" | "no_visible_text" | "mid_token";

export interface QuoteFailure {
  path: string;
  quote: string;
  reason: QuoteFailureReason;
}

export interface QuoteVerification {
  ok: boolean;
  failures: QuoteFailure[];
}

const FIELD_NAMES = [
  "lineRef",
  "quantity",
  "uom",
  "unitPrice",
  "currency",
  "priceBasis",
  "promisedDate",
  "shipDate",
] as const;

export const normalize = (value: string): string =>
  value.normalize("NFC").replace(/\p{White_Space}+/gu, " ");

const WORD_CHAR = /^[\p{L}\p{N}]$/u;
const DIGIT = /^\p{N}$/u;
const JOINER = /^[.,]$/;
const FORMAT_CHAR = /^\p{Cf}$/u;

interface Neighbour {
  char: string;
  // Index just before (backward) or at the start (forward) of the character.
  index: number;
}

// Nearest character before `index` that is not a format character.
// Code point aware, so characters outside the BMP are not split.
function before(text: string, index: number): Neighbour | undefined {
  let i = index;
  while (i > 0) {
    let start = i - 1;
    const unit = text.charCodeAt(start);
    if (unit >= 0xdc00 && unit <= 0xdfff && start > 0) {
      const high = text.charCodeAt(start - 1);
      if (high >= 0xd800 && high <= 0xdbff) start -= 1;
    }
    const char = text.slice(start, i);
    if (!FORMAT_CHAR.test(char)) return { char, index: start };
    i = start;
  }
  return undefined;
}

// Nearest character at or after `index` that is not a format character.
function after(text: string, index: number): Neighbour | undefined {
  let i = index;
  while (i < text.length) {
    const char = String.fromCodePoint(text.codePointAt(i) ?? 0);
    if (!FORMAT_CHAR.test(char)) return { char, index: i };
    i += char.length;
  }
  return undefined;
}

const visibleChars = (quote: string): string[] =>
  Array.from(quote).filter((char) => !FORMAT_CHAR.test(char));

export function startsMidToken(
  text: string,
  start: number,
  quote: string,
): boolean {
  const [first = "", second = ""] = visibleChars(quote);
  const prev = before(text, start);
  if (prev === undefined) return false;
  if (JOINER.test(first)) {
    return DIGIT.test(second) && DIGIT.test(prev.char);
  }
  if (!WORD_CHAR.test(first)) return false;
  if (WORD_CHAR.test(prev.char)) return true;
  if (DIGIT.test(first) && JOINER.test(prev.char)) {
    const beyond = before(text, prev.index);
    return beyond !== undefined && DIGIT.test(beyond.char);
  }
  return false;
}

export function endsMidToken(
  text: string,
  end: number,
  quote: string,
): boolean {
  const chars = visibleChars(quote);
  const last = chars.at(-1) ?? "";
  const secondLast = chars.at(-2) ?? "";
  const next = after(text, end);
  if (next === undefined) return false;
  if (JOINER.test(last)) {
    return DIGIT.test(secondLast) && DIGIT.test(next.char);
  }
  if (!WORD_CHAR.test(last)) return false;
  if (WORD_CHAR.test(next.char)) return true;
  if (DIGIT.test(last) && JOINER.test(next.char)) {
    const beyond = after(text, next.index + next.char.length);
    return beyond !== undefined && DIGIT.test(beyond.char);
  }
  return false;
}

type Located = "proper" | "mid_token" | "absent";

function locate(text: string, quote: string): Located {
  let result: Located = "absent";
  let from = text.indexOf(quote);
  while (from !== -1) {
    const end = from + quote.length;
    if (!startsMidToken(text, from, quote) && !endsMidToken(text, end, quote)) {
      return "proper";
    }
    result = "mid_token";
    from = text.indexOf(quote, from + 1);
  }
  return result;
}

function check(raw: string, texts: string[]): QuoteFailureReason | null {
  const quote = normalize(raw).trim();
  if (quote.replace(/[\p{Cf}\s]/gu, "") === "") return "no_visible_text";
  // A lone surrogate is not well-formed Unicode (String.prototype.isWellFormed
  // is not in the configured lib), so it can never match.
  if (/\p{Cs}/u.test(quote)) return "not_found";
  let sawMidToken = false;
  for (const text of texts) {
    const found = locate(text, quote);
    if (found === "proper") return null;
    if (found === "mid_token") sawMidToken = true;
  }
  return sawMidToken ? "mid_token" : "not_found";
}

export function verifyQuotes(
  extraction: ReplyExtraction,
  source: QuoteSource,
): QuoteVerification {
  const texts = [source.subject, source.newMessage, source.attachmentsText]
    .filter((text): text is string => text !== null)
    .map(normalize);
  const failures: QuoteFailure[] = [];

  const verify = (path: string, quote: string | null): void => {
    if (quote === null) return;
    const reason = check(quote, texts);
    if (reason !== null) failures.push({ path, quote, reason });
  };

  verify("replyTypeQuote", extraction.replyTypeQuote);
  for (const name of FIELD_NAMES) {
    extraction[name].quotes.forEach((quote, i) => {
      verify(`${name}.quotes[${String(i)}]`, quote);
    });
  }
  extraction.deliverySplits.forEach((split, i) => {
    verify(`deliverySplits[${String(i)}].quantity`, split.quantity);
    verify(`deliverySplits[${String(i)}].date`, split.date);
  });
  verify("acceptanceQuote", extraction.acceptanceQuote);
  verify("caveatQuote", extraction.caveatQuote);

  return { ok: failures.length === 0, failures };
}
