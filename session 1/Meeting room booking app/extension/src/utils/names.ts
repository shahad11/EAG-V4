/**
 * Display name cleanup: trim and collapse internal spaces.
 * "  Ahamed   S " -> "Ahamed S"
 */
export function normalizeDisplayName(name: string): string {
  return name.replace(/\s+/g, ' ').trim();
}

/** Uniqueness key: case-insensitive comparison. "AHAMED" and "ahamed" are the same person. */
export function nameKey(name: string): string {
  return normalizeDisplayName(name).toLowerCase();
}
