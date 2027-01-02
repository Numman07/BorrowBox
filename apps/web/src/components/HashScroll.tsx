import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Scrolls to the element named by the URL hash after navigation.
 *
 * Menu links such as "How it works" point at homepage sections
 * (/#how-it-works). React Router changes the route without a page
 * load, so the browser never performs its native anchor jump; and
 * on a fresh load the section is not in the DOM yet when the
 * browser looks for it, so the page stayed at the top. This
 * component performs the jump once the target exists, retrying
 * briefly because homepage sections move as listings and
 * categories load. Any manual scroll cancels the retries.
 */
export default function HashScroll(): null {
  const { pathname, search, hash, key } = useLocation();
  const previous = useRef<{ pathname: string; search: string; hash: string } | null>(null);

  useEffect(() => {
    const prev = previous.current;
    previous.current = { pathname, search, hash };
    if (hash === '') {
      // New page, or tapping the nav link for the page already open
      // (Browse while scrolled down on Browse): go back to the top.
      // A search/filter change on the same page keeps its position.
      const samePlace =
        prev !== null && prev.pathname === pathname && prev.search === search && prev.hash === '';
      if (prev !== null && (prev.pathname !== pathname || samePlace)) {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      }
      return;
    }
    let id: string;
    try {
      id = decodeURIComponent(hash.slice(1));
    } catch {
      return;
    }
    if (id === '') return;

    let userMoved = false;
    const stop = (): void => {
      userMoved = true;
    };
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchmove', stop, { passive: true });

    const timers = [0, 100, 300, 700, 1200].map((delay) =>
      window.setTimeout(() => {
        if (userMoved) return;
        document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'instant' });
      }, delay),
    );

    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchmove', stop);
    };
  }, [pathname, search, hash, key]);

  return null;
}
