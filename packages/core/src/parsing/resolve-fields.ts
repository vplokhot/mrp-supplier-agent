import type { ReplyExtraction, UomCode } from "@mrp/schemas";
import { parseDate, toPlantDate } from "./dates.js";
import { normalizeUom, type UomAliases } from "./normalize-uom.js";
import {
  parseCurrency,
  parsePrice,
  parsePriceBasis,
  parseQuantity,
} from "./prices-quantities.js";

// Turns each field's quote into a parsed value or a field-level ambiguity
// (R6 reads the result; nothing is decided here). Pure (invariant 5): the
// sent time and zone come in through the context.

export type FieldName =
  | "lineRef"
  | "quantity"
  | "uom"
  | "unitPrice"
  | "currency"
  | "priceBasis"
  | "promisedDate"
  | "shipDate"
  | `deliverySplits.${number}.quantity`
  | `deliverySplits.${number}.date`;

export type Parsed<T> =
  | { state: "not_stated" }
  | { state: "resolved"; value: T }
  | { state: "ambiguous"; reason: string };

export type Unit =
  { kind: "known"; uom: UomCode } | { kind: "unknown"; text: string };

export interface ResolvedExtraction {
  lineRef: Parsed<number>;
  quantity: Parsed<number>;
  uom: Parsed<Unit>;
  unitPrice: Parsed<number>;
  currency: Parsed<string>;
  priceBasis: Parsed<{ uom: UomCode | null }>;
  promisedDate: Parsed<string>;
  shipDate: Parsed<string>;
  deliverySplits: {
    quantity: Parsed<number> | null;
    date: Parsed<string> | null;
  }[];
  ambiguities: { field: FieldName; reason: string }[];
}

export interface ResolveContext {
  sentAt: string;
  timeZone: string;
  uomAliases: UomAliases;
}

export type LineRefParse =
  | { status: "resolved"; line: number }
  | {
      status: "ambiguous";
      reason: "no_number" | "multiple_numbers" | "unrecognized_text";
    };

type Field = ReplyExtraction["lineRef"];

const NOT_STATED = { state: "not_stated" } as const;

const resolved = <T>(value: T): Parsed<T> => ({ state: "resolved", value });
const ambiguous = (reason: string): Parsed<never> => ({
  state: "ambiguous",
  reason,
});

// --- parseLineRef -----------------------------------------------------------

const LABEL = "(?:line item|line|item|ln|pos|position)";
// Optional label, optional marker, one number 1-9999, nothing else.
const LINE_REF = new RegExp(
  `^(?:${LABEL}\\b\\.?)?\\s*(?:#|no\\b\\.?)?\\s*([1-9]\\d{0,3})$`,
  "i",
);
const LABEL_AND_MARKER = new RegExp(
  `^(?:${LABEL}\\b\\.?)?\\s*(?:#|no\\b\\.?)?\\s*`,
  "i",
);
// A whole number that is not part of a decimal, an exponent or a signed value.
const STANDALONE_NUMBER = /(?<![\w.-])\d+(?![\w]|\.\d)/g;

export function parseLineRef(quote: string): LineRefParse {
  const text = quote.trim().replace(/[.,;:]+$/, "");
  if (!/\p{Nd}/u.test(text)) {
    const head = LABEL_AND_MARKER.exec(text)?.[0] ?? "";
    // "item two" names a line in words; "the second line" names no number.
    const wordsAfterLabel = head !== "" && text.length > head.length;
    return {
      status: "ambiguous",
      reason: wordsAfterLabel ? "unrecognized_text" : "no_number",
    };
  }
  if ((text.match(STANDALONE_NUMBER) ?? []).length > 1) {
    return { status: "ambiguous", reason: "multiple_numbers" };
  }
  const digits = LINE_REF.exec(text)?.[1];
  if (digits === undefined) {
    return { status: "ambiguous", reason: "unrecognized_text" };
  }
  return { status: "resolved", line: Number(digits) };
}

// --- per-field resolvers ----------------------------------------------------

/** The single quote of a stated field, otherwise null. */
function statedQuote(field: Field): string | null {
  return field.state === "stated" ? (field.quotes[0] ?? null) : null;
}

/** C1-C3: not_stated stays, agent ambiguity is not parsed, one quote is parsed. */
function resolveField<T>(
  field: Field,
  parse: (quote: string) => Parsed<T>,
): Parsed<T> {
  if (field.state === "ambiguous") return ambiguous("agent_ambiguous");
  const quote = statedQuote(field);
  return quote === null ? NOT_STATED : parse(quote);
}

function fromLineRef(quote: string): Parsed<number> {
  const parse = parseLineRef(quote);
  return parse.status === "resolved"
    ? resolved(parse.line)
    : ambiguous(parse.reason);
}

function fromQuantity(quote: string, aliases: UomAliases): Parsed<number> {
  const parse = parseQuantity(quote, aliases);
  return parse.status === "resolved"
    ? resolved(parse.value)
    : ambiguous(parse.reason);
}

function fromUom(quote: string, aliases: UomAliases): Parsed<Unit> {
  const uom = normalizeUom(quote, aliases);
  return resolved(
    uom === null ? { kind: "unknown", text: quote } : { kind: "known", uom },
  );
}

function fromPrice(quote: string): Parsed<number> {
  const parse = parsePrice(quote);
  return parse.status === "resolved"
    ? resolved(parse.cents)
    : ambiguous(parse.reason);
}

function fromCurrency(quote: string): Parsed<string> {
  const parse = parseCurrency(quote);
  if (parse.status === "none") return ambiguous("no_currency");
  return parse.status === "resolved"
    ? resolved(parse.currency)
    : ambiguous(parse.reason);
}

function fromBasis(
  quote: string,
  aliases: UomAliases,
): Parsed<{ uom: UomCode | null }> {
  const parse = parsePriceBasis(quote, aliases);
  return parse.status === "resolved"
    ? resolved({ uom: parse.uom })
    : ambiguous(parse.reason);
}

/** C8: a date earlier than the sent date (plant time zone) is ambiguous. */
function fromDate(
  quote: string,
  context: ResolveContext,
  plantDate: string,
): Parsed<string> {
  const parse = parseDate(quote, context.sentAt, context.timeZone);
  if (parse.status === "ambiguous") return ambiguous(parse.reason);
  return parse.date < plantDate
    ? ambiguous("before_sent_date")
    : resolved(parse.date);
}

// --- cross-field rules ------------------------------------------------------

/** C9: the currency named in the price quote fills or checks the currency field. */
function withPriceCurrency(
  currency: Parsed<string>,
  priceQuote: string | null,
  unitPrice: Parsed<number>,
): Parsed<string> {
  if (priceQuote === null) return currency;
  const fromPriceQuote = parseCurrency(priceQuote);
  if (
    unitPrice.state === "resolved" &&
    fromPriceQuote.status === "ambiguous" &&
    fromPriceQuote.reason !== "bare_symbol"
  ) {
    return ambiguous(
      fromPriceQuote.reason === "conflict"
        ? "currency_conflict"
        : fromPriceQuote.reason,
    );
  }
  if (
    fromPriceQuote.status === "ambiguous" &&
    fromPriceQuote.reason === "conflict"
  ) {
    return ambiguous("currency_conflict");
  }
  if (fromPriceQuote.status !== "resolved") return currency;
  if (currency.state === "not_stated") return resolved(fromPriceQuote.currency);
  if (
    currency.state === "resolved" &&
    currency.value !== fromPriceQuote.currency
  ) {
    return ambiguous("currency_conflict");
  }
  return currency;
}

/** C10: the basis field combined with a basis phrase in the price quote. */
function withPriceBasis(
  basis: Parsed<{ uom: UomCode | null }>,
  priceQuote: string | null,
  aliases: UomAliases,
): Parsed<{ uom: UomCode | null }> {
  if (priceQuote === null) return basis;
  const fromPriceQuote = fromBasis(priceQuote, aliases);
  if (
    fromPriceQuote.state === "ambiguous" &&
    fromPriceQuote.reason === "no_basis"
  ) {
    return basis;
  }
  if (basis.state === "not_stated") return fromPriceQuote;
  if (basis.state === "ambiguous") return basis;
  if (fromPriceQuote.state === "ambiguous") return fromPriceQuote;
  if (
    fromPriceQuote.state === "resolved" &&
    fromPriceQuote.value.uom !== basis.value.uom
  ) {
    return ambiguous("basis_conflict");
  }
  return basis;
}

function sameUnit(a: Unit, b: Unit): boolean {
  if (a.kind === "known") return b.kind === "known" && a.uom === b.uom;
  return b.kind === "unknown" && a.text === b.text;
}

/** C11: the unit in the quantity quote fills or checks the uom field. */
function withQuantityUnit(
  uom: Parsed<Unit>,
  quantityQuote: string | null,
  aliases: UomAliases,
): Parsed<Unit> {
  if (quantityQuote === null) return uom;
  const parse = parseQuantity(quantityQuote, aliases);
  if (parse.status !== "resolved" || parse.unit.kind === "none") return uom;
  const unit = parse.unit;
  if (uom.state === "not_stated") return resolved(unit);
  if (uom.state === "resolved" && !sameUnit(uom.value, unit)) {
    return ambiguous("unit_conflict");
  }
  return uom;
}

/** C7: a ship date alone does not say when the goods reach our site. */
function withShipDateOnly(
  promised: Parsed<string>,
  shipDate: Field,
): Parsed<string> {
  return promised.state === "not_stated" && shipDate.state === "stated"
    ? ambiguous("only_ship_date")
    : promised;
}

// --- resolveFields ----------------------------------------------------------

export function resolveFields(
  extraction: ReplyExtraction,
  context: ResolveContext,
): ResolvedExtraction {
  const aliases = context.uomAliases;
  const plantDate = toPlantDate(context.sentAt, context.timeZone); // C14
  const date = (quote: string) => fromDate(quote, context, plantDate);
  const priceQuote = statedQuote(extraction.unitPrice);

  const lineRef = resolveField(extraction.lineRef, fromLineRef);
  const quantity = resolveField(extraction.quantity, (q) =>
    fromQuantity(q, aliases),
  );
  const uom = withQuantityUnit(
    resolveField(extraction.uom, (q) => fromUom(q, aliases)),
    statedQuote(extraction.quantity),
    aliases,
  );
  const unitPrice = resolveField(extraction.unitPrice, fromPrice);
  const currency = withPriceCurrency(
    resolveField(extraction.currency, fromCurrency),
    priceQuote,
    unitPrice,
  );
  const priceBasis = withPriceBasis(
    resolveField(extraction.priceBasis, (q) => fromBasis(q, aliases)),
    priceQuote,
    aliases,
  );
  const promisedDate = withShipDateOnly(
    resolveField(extraction.promisedDate, date),
    extraction.shipDate,
  );
  const shipDate = resolveField(extraction.shipDate, date);
  // C17: a split's unit must match the resolved uom; it is never adopted.
  const withUomCheck = (parsed: Parsed<number>, quote: string) => {
    if (parsed.state !== "resolved" || uom.state !== "resolved") return parsed;
    const unit = parseQuantity(quote, aliases);
    return unit.status === "resolved" &&
      unit.unit.kind !== "none" &&
      !sameUnit(uom.value, unit.unit)
      ? ambiguous("unit_conflict")
      : parsed;
  };
  const deliverySplits = extraction.deliverySplits.map((split) => ({
    quantity:
      split.quantity === null
        ? null
        : withUomCheck(fromQuantity(split.quantity, aliases), split.quantity),
    date: split.date === null ? null : date(split.date),
  }));

  // C12: every ambiguous field once, in schema order.
  const ordered: [FieldName, Parsed<unknown> | null][] = [
    ["lineRef", lineRef],
    ["quantity", quantity],
    ["uom", uom],
    ["unitPrice", unitPrice],
    ["currency", currency],
    ["priceBasis", priceBasis],
    ["promisedDate", promisedDate],
    ["shipDate", shipDate],
    ...deliverySplits.flatMap(
      (split, i): [FieldName, Parsed<unknown> | null][] => [
        [`deliverySplits.${String(i)}.quantity` as FieldName, split.quantity],
        [`deliverySplits.${String(i)}.date` as FieldName, split.date],
      ],
    ),
  ];
  const ambiguities = ordered.flatMap(([field, parsed]) =>
    parsed?.state === "ambiguous" ? [{ field, reason: parsed.reason }] : [],
  );

  return {
    lineRef,
    quantity,
    uom,
    unitPrice,
    currency,
    priceBasis,
    promisedDate,
    shipDate,
    deliverySplits,
    ambiguities,
  };
}
