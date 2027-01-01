/**
 * Build safe PostgreSQL search inputs from a user's search text.
 *
 * Prisma passes the `search` value straight to to_tsquery, which
 * throws on stray operators (for example `!!!` or an unbalanced
 * parenthesis). Only letters, digits and combining marks survive
 * here, so the result is always a valid conjunction of prefix
 * terms: `key` becomes `key:*`, which matches "keyboard" while
 * the user is still typing. Returns null when no searchable term
 * remains — the caller then returns an empty result instead of
 * erroring.
 */
export function buildSearchTerms(q: string): string[] {
  return (
    q
      .split(/\s+/)
      // Keep letters, digits AND combining marks (\p{M}): Bangla
      // vowel signs such as া are marks, not letters — stripping
      // them would corrupt words (ঢাকা would become ঢক).
      .map((term) => term.replace(/[^\p{L}\p{N}\p{M}]/gu, ''))
      .filter((term) => term !== '')
  );
}

export function buildTsQuery(q: string): string | null {
  const terms = buildSearchTerms(q);
  if (terms.length === 0) return null;
  return terms.map((term) => `${term}:*`).join(' & ');
}

/**
 * Escape a term for use inside an ILIKE pattern. The caller wraps
 * it in %...% and binds it as a parameter with ESCAPE '\\', so
 * %, _ and \\ in user input match literally, never as wildcards.
 * Substring matching is what lets "board" find "keyboard", which
 * prefix full-text search cannot do.
 */
export function escapeLikeTerm(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&');
}
