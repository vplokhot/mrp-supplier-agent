import type { UomCode } from "@mrp/schemas";

/** Alias table, keyed by lowercase spelling. Supplied by the caller (R9). */
export type UomAliases = Record<string, UomCode>;

/**
 * Maps a supplier unit spelling to a canonical code using only the given
 * table. Unknown or empty input returns null so R9 treats it as different.
 *
 * ASCII-only policy: any input containing a character above U+007F returns
 * null. The check runs on the raw input, before trim/lowercase/lookup, so
 * Unicode whitespace (e.g. non-breaking space) is rejected rather than
 * trimmed, and compatibility characters (e.g. Kelvin sign) are never folded
 * into a table key.
 */
export function normalizeUom(
  value: string,
  aliases: UomAliases,
): UomCode | null {
  if (/[\u0080-\uFFFF]/.test(value)) return null;
  const key = value.trim().toLowerCase();
  if (key === "") return null;
  return Object.hasOwn(aliases, key) ? (aliases[key] ?? null) : null;
}
