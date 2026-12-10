export type UomCode = "EA" | "M" | "KG";

/** Alias table, keyed by lowercase spelling. Supplied by the caller (R9). */
export type UomAliases = Record<string, UomCode>;

/**
 * Maps a supplier unit spelling to a canonical code using only the given
 * table. Unknown or empty input returns null so R9 treats it as different.
 */
export function normalizeUom(
  value: string,
  aliases: UomAliases,
): UomCode | null {
  const key = value.trim().toLowerCase();
  if (key === "") return null;
  return Object.hasOwn(aliases, key) ? (aliases[key] ?? null) : null;
}
