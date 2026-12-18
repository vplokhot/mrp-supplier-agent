import { z } from "zod";

// What the agent submits (architecture.md, section 5). Untrusted input: this
// schema is the first gate. Whether a quote appears in the reply is checked
// elsewhere.

const quote = z.string().refine((text) => text.trim().length > 0, {
  error: "a quote must not be blank",
});

export const ReplyTypeSchema = z.enum([
  "confirmation",
  "date_change",
  "quantity_change",
  "price_change",
  "partial_shipment",
  "irrelevant",
  "other",
]);
export type ReplyType = z.infer<typeof ReplyTypeSchema>;

export const ExtractedFieldSchema = z
  .strictObject({
    state: z.enum(["stated", "not_stated", "ambiguous"]),
    quotes: z.array(quote),
  })
  .refine(
    ({ state, quotes }) =>
      state === "not_stated"
        ? quotes.length === 0
        : state === "stated"
          ? quotes.length === 1
          : quotes.length >= 2,
    { error: "the number of quotes does not match the state" },
  );
export type ExtractedField = z.infer<typeof ExtractedFieldSchema>;

const DeliverySplitSchema = z
  .strictObject({
    quantity: quote.nullable(),
    date: quote.nullable(),
  })
  .refine((split) => split.quantity !== null || split.date !== null, {
    error: "a delivery split needs a quantity or a date",
  });

export const ReplyExtractionSchema = z
  .strictObject({
    replyType: ReplyTypeSchema,
    replyTypeQuote: quote.nullable(),
    lineRef: ExtractedFieldSchema,
    quantity: ExtractedFieldSchema,
    uom: ExtractedFieldSchema,
    unitPrice: ExtractedFieldSchema,
    currency: ExtractedFieldSchema,
    priceBasis: ExtractedFieldSchema,
    promisedDate: ExtractedFieldSchema,
    shipDate: ExtractedFieldSchema,
    deliverySplits: z.array(DeliverySplitSchema),
    acceptanceQuote: quote.nullable(),
    caveatQuote: quote.nullable(),
  })
  .refine(
    (extraction) =>
      extraction.replyTypeQuote !== null ||
      (extraction.replyType !== "confirmation" &&
        extraction.replyType !== "date_change"),
    { error: "a confirmation or date change needs a replyTypeQuote" },
  );
export type ReplyExtraction = z.infer<typeof ReplyExtractionSchema>;
