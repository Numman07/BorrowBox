/**
 * Build a safe PostgreSQL tsquery string from a user's search
 * input (blueprint §5.3).
 *
 * Prisma passes the `search` value straight to to_tsquery, which
 * throws on stray operators (for example `!!!` or an unbalanced
 * parenthesis). Only letters and digits survive here, so the
 * result is always a valid conjunction of terms. Returns null
 * when no searchable term remains — the caller then returns an
 * empty result instead of erroring.
 */
export function buildTsQuery(q: string): string | null {
  const terms = q
    .split(/\s+/)
    // Keep letters, digits AND combining marks (\p{M}): Bangla
    // vowel signs such as া are marks, not letters — stripping
    // them would corrupt words (ঢাকা would become ঢক).
    .map((term) => term.replace(/[^\p{L}\p{N}\p{M}]/gu, ''))
    .filter((term) => term !== '');
  if (terms.length === 0) return null;
  return terms.join(' & ');
}
