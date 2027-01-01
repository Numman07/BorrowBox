import { useEffect } from 'react';

const DEFAULT_TITLE = 'BorrowBox — Borrow Items From Your Community | Community Borrowing Platform';
const DEFAULT_DESCRIPTION =
  'BorrowBox is a free community borrowing platform. Borrow tools, books, electronics and household items from neighbours instead of buying, and lend what you own.';

/** Sets the document title and meta description for a public page,
 * restoring the site defaults when the page unmounts. */
export function usePageMeta(title?: string, description?: string): void {
  useEffect(() => {
    const previousTitle = document.title;
    const meta = document.querySelector('meta[name="description"]');
    const previousDescription = meta?.getAttribute('content') ?? null;
    if (title) document.title = title;
    if (description && meta) meta.setAttribute('content', description);
    return () => {
      document.title = previousTitle || DEFAULT_TITLE;
      if (meta && previousDescription !== null) {
        meta.setAttribute('content', previousDescription || DEFAULT_DESCRIPTION);
      }
    };
  }, [title, description]);
}
