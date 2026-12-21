/**
 * Accent- and case-insensitive folding with a map back to original offsets.
 * Used for matching Vietnamese/English free text without losing evidence spans.
 */
const lowerCaseCache = new Map<number, string>();
const MAX_LOWER_CASE_CACHE_ENTRIES = 4096;

function foldCodePointSlow(codePoint: number): string {
  const cached = lowerCaseCache.get(codePoint);
  if (cached !== undefined) return cached;
  const original = String.fromCodePoint(codePoint);
  const lowered = original
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/đ/gu, "d");
  if (lowerCaseCache.size >= MAX_LOWER_CASE_CACHE_ENTRIES) {
    lowerCaseCache.clear();
  }
  lowerCaseCache.set(codePoint, lowered);
  return lowered;
}

export function foldWithMap(input: string): { folded: string; map: number[] } {
  let folded = "";
  const map: number[] = [];

  for (let index = 0; index < input.length; ) {
    const codePoint = input.codePointAt(index);
    if (codePoint === undefined) break;
    const originalLength = codePoint > 0xffff ? 2 : 1;

    if (codePoint < 0x80) {
      // ASCII: single character, only A-Z change.
      const lower = codePoint >= 65 && codePoint <= 90 ? codePoint + 32 : codePoint;
      folded += String.fromCharCode(lower);
      map.push(index);
    } else {
      const lowered = foldCodePointSlow(codePoint);
      for (const char of lowered) {
        folded += char;
        map.push(index);
      }
    }
    index += originalLength;
  }

  return { folded, map };
}

export function foldText(input: string): string {
  const stripped = input.normalize("NFD").replace(/\p{M}+/gu, "");
  // Per-code-point lowercasing never applies Greek final sigma; guard the
  // only context-sensitive lowercase mapping to keep results identical.
  const lowered = stripped.includes("Σ")
    ? stripped.replace(/Σ/g, "σ").toLowerCase()
    : stripped.toLowerCase();
  return lowered.replace(/đ/gu, "d");
}

export function normalizeFreeText(input: string): string {
  return foldText(input)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}
