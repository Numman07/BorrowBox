/**
 * Listing slugs (blueprint §5.2, §10: unique Listing.slug).
 *
 * A slug is derived from the title at creation and never changes
 * afterwards, so links and bookmarks stay stable when the owner
 * edits the title.
 */
export function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/, '');
  return slug === '' ? 'listing' : slug;
}

/**
 * Find a free slug for a listing title. Tries the bare slug,
 * then slug-2, slug-3, … and finally a random suffix, so creation
 * never fails on a title collision.
 */
export async function generateUniqueSlug(
  base: string,
  exists: (slug: string) => Promise<boolean>,
): Promise<string> {
  if (!(await exists(base))) return base;
  for (let n = 2; n <= 100; n += 1) {
    const candidate = `${base}-${n}`;
    if (!(await exists(candidate))) return candidate;
  }
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base}-${suffix}`;
}
