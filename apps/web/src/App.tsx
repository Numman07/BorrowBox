import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  BrowserRouter,
  Link,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { settingsApi } from './lib/api';
import Landing from './pages/Landing';
import BrowsePage from './pages/BrowsePage';
import ListingDetailPage from './pages/ListingDetailPage';
import ListingFormPage from './pages/ListingFormPage';
import MyListingsPage from './pages/MyListingsPage';
import BookingsPage from './pages/BookingsPage';
import CalendarPage from './pages/CalendarPage';
import BookingDetailPage from './pages/BookingDetailPage';
import MessagesPage from './pages/MessagesPage';
import NotificationsPage from './pages/NotificationsPage';
import NotificationsBell from './components/NotificationsBell';
import RegisterPage from './pages/RegisterPage';
import LoginPage from './pages/LoginPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import VerifyEmailPage from './pages/VerifyEmailPage';
import ProfilePage from './pages/ProfilePage';
import ChangePasswordPage from './pages/ChangePasswordPage';
import DeleteAccountPage from './pages/DeleteAccountPage';
import PublicProfilePage from './pages/PublicProfilePage';
import AdminPage from './pages/AdminPage';
import SavedPage from './pages/SavedPage';
import SafetyPage from './pages/SafetyPage';
import SupportPage from './pages/SupportPage';
import ConfirmEmailChangePage from './pages/ConfirmEmailChangePage';
import LegalPage from './pages/LegalPage';
import { ToastHost } from './components/Toast';
import HashScroll from './components/HashScroll';
import { IdentityReminder } from './components/IdentityVerification';

/**
 * iPhone-style liquid active indicator (sir, 2027-01-03): one
 * glossy pill slides and stretches watery from the old tab to
 * the new one instead of the mark jumping instantly. The pill
 * is measured against the active link; transform/width animate
 * with a spring overshoot in CSS (.bb-liquid-pill) plus a small
 * squash-and-stretch. First placement and reduced-motion users
 * get no animation.
 */
function useLiquidIndicator(
  activeKey: string | null,
): [
  (element: HTMLElement | null) => void,
  (element: HTMLSpanElement | null) => void,
  (key: string) => (element: HTMLAnchorElement | null) => void,
  boolean,
] {
  const navRef = useRef<HTMLElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const itemsRef = useRef(new Map<string, HTMLAnchorElement>());
  const placedRef = useRef(false);
  const [pillVisible, setPillVisible] = useState(false);

  const itemRef = useCallback(
    (key: string) =>
      (element: HTMLAnchorElement | null): void => {
        if (element === null) itemsRef.current.delete(key);
        else itemsRef.current.set(key, element);
      },
    [],
  );

  useLayoutEffect(() => {
    const nav = navRef.current;
    const pill = pillRef.current;
    if (nav === null || pill === null) return undefined;

    const place = (animate: boolean): void => {
      const target = activeKey === null ? undefined : itemsRef.current.get(activeKey);
      if (target === undefined || target.offsetWidth === 0) {
        setPillVisible(false);
        return;
      }
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      // Resize re-placement must keep the transition: killing it
      // here cancelled the slide whenever the page height (and
      // scrollbar) changed on navigation.
      if (reduced || !placedRef.current) {
        pill.style.transition = 'none';
      } else if (animate) {
        pill.style.transition = '';
        pill.animate(
          [
            { scale: '1 1' },
            { scale: '1.07 0.9', offset: 0.35 },
            { scale: '0.98 1.04', offset: 0.72 },
            { scale: '1 1' },
          ],
          { duration: 560, easing: 'ease-out' },
        );
      }
      pill.style.width = `${target.offsetWidth}px`;
      pill.style.height = `${target.offsetHeight}px`;
      pill.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
      if (reduced || !placedRef.current) {
        // Flush the un-animated placement, then restore transitions.
        void pill.offsetWidth;
        pill.style.transition = '';
      }
      placedRef.current = true;
      setPillVisible(true);
    };

    place(true);
    const observer = new ResizeObserver(() => place(false));
    observer.observe(nav);
    // The active tab itself can resize without the nav resizing
    // (guest 3 tabs -> signed-in 6 tabs when auth loads); without
    // this the pill kept the old wider guest-tab width.
    const target = activeKey === null ? undefined : itemsRef.current.get(activeKey);
    if (target !== undefined) observer.observe(target);
    return () => observer.disconnect();
  }, [activeKey]);

  const setNav = useCallback((element: HTMLElement | null) => {
    navRef.current = element;
  }, []);
  const setPill = useCallback((element: HTMLSpanElement | null) => {
    pillRef.current = element;
  }, []);
  return [setNav, setPill, itemRef, pillVisible];
}

function Header(): React.ReactElement {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const headerActive = pathname.startsWith('/browse')
    ? 'browse'
    : pathname.startsWith('/bookings')
      ? 'bookings'
      : null;
  const [setHeaderNav, setHeaderPill, headerItemRef, headerPillVisible] =
    useLiquidIndicator(headerActive);

  // The native <details> menu stays open across route changes
  // unless closed explicitly, covering the page just opened.
  function closeMenu(): void {
    menuRef.current?.removeAttribute('open');
  }

  // Same Menu contents on laptop and phone (sir, 2027-01-03):
  // the desktop nav is hidden on mobile, so Calendar and the
  // other Menu options were unreachable there.
  const menuLinks = [
    { to: '/#categories', label: 'Categories' },
    { to: '/#how-it-works', label: 'How it works' },
    { to: '/safety', label: 'Safety' },
    ...(user !== null
      ? [
          { to: '/my-listings', label: 'My listings' },
          { to: '/calendar', label: 'Calendar' },
          { to: '/saved', label: 'Saved items' },
          ...(user.role === 'MODERATOR' || user.role === 'ADMIN'
            ? [{ to: '/admin', label: 'Admin' }]
            : []),
        ]
      : []),
  ];

  // Mobile menu closes on route change, outside tap and Escape.
  const [menuPathname, setMenuPathname] = useState(pathname);
  if (menuPathname !== pathname) {
    setMenuPathname(pathname);
    setMobileMenuOpen(false);
  }
  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    function onPointerDown(event: PointerEvent): void {
      if (!mobileMenuRef.current?.contains(event.target as Node)) setMobileMenuOpen(false);
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen]);

  async function onLogout(): Promise<void> {
    await logout();
    // React Router 7's navigate() returns void | Promise<void>.
    void navigate('/');
  }

  return (
    <header className="sticky top-0 z-40 border-b border-white/80 bg-white/92 shadow-[inset_0_1px_0_#fff,0_1px_0_rgb(234_88_12/0.12),0_10px_24px_-18px_rgb(124_45_18/0.5)]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
        <Link
          to="/"
          aria-label="BorrowBox home"
          className="flex shrink-0 items-center gap-2 text-xl font-bold tracking-tight"
        >
          <span
            className="bb-card-media flex h-10 w-10 items-center justify-center bb-tile-gloss rounded-[0.85rem] text-base font-extrabold text-white ring-1 ring-cyan-700/40 transition duration-200 hover:scale-105"
            aria-hidden="true"
          >
            B
          </span>
          {/* Wordmark hidden on phones (correction D4 follow-up,
              13 Dec 2026): logo + bell + Profile + Log out + the
              API dot did not fit at 390px and overlapped. */}
          <span className="hidden sm:inline">BorrowBox</span>
        </Link>
        <nav
          ref={setHeaderNav}
          aria-label="Main navigation"
          className="relative hidden items-center gap-1.5 text-sm font-medium text-slate-600 md:flex"
        >
          <span
            ref={setHeaderPill}
            aria-hidden="true"
            className={`bb-liquid-pill bb-btn-gloss pointer-events-none absolute left-0 top-0 rounded-full bg-cyan-700 shadow-card ring-1 ring-orange-300/60 ${
              headerPillVisible ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <NavLink
            ref={headerItemRef('browse')}
            className={({ isActive }) =>
              `relative z-10 rounded-full px-3.5 py-2 transition-colors duration-300 hover:text-cyan-800 ${
                isActive ? 'font-semibold text-white hover:text-white' : ''
              }`
            }
            to="/browse"
          >
            Browse
          </NavLink>
          {user !== null ? (
            <>
              <Link
                className="bb-btn-gloss rounded-full bg-cyan-700 px-4 py-2 font-semibold text-white transition duration-200 hover:-translate-y-0.5 hover:bg-cyan-800 active:translate-y-0"
                to="/listings/new"
              >
                + Add item
              </Link>
              <NavLink
                ref={headerItemRef('bookings')}
                className={({ isActive }) =>
                  `relative z-10 rounded-full px-3.5 py-2 transition-colors duration-300 hover:text-cyan-800 ${
                    isActive ? 'font-semibold text-white hover:text-white' : ''
                  }`
                }
                to="/bookings"
              >
                My bookings
              </NavLink>
            </>
          ) : null}
          <details ref={menuRef} className="group relative">
            <summary className="cursor-pointer list-none rounded-full px-3 py-2 transition hover:bg-slate-100 hover:text-cyan-800 [&::-webkit-details-marker]:hidden">
              Menu <span aria-hidden="true">▾</span>
            </summary>
            <div className="bb-surface absolute right-0 z-50 mt-2 flex w-56 flex-col rounded-[1.35rem] border border-slate-200/80 p-2 shadow-lift">
              {menuLinks.map((link) => (
                <Link
                  key={link.to}
                  className="rounded-xl px-3 py-2.5 transition hover:bg-cyan-50 hover:text-cyan-800"
                  to={link.to}
                  onClick={closeMenu}
                >
                  {link.label}
                </Link>
              ))}
            </div>
          </details>
        </nav>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 sm:flex-none sm:gap-3">
          <NotificationsBell />
          {user !== null ? (
            <>
              <Link
                to="/profile"
                className="max-w-28 truncate whitespace-nowrap rounded-full px-2 py-2 sm:px-3 text-sm font-medium text-slate-700 transition hover:bg-slate-100 sm:max-w-none"
              >
                {/* Short label on phones (correction D4): a long
                    display name squeezed the header and wrapped
                    the Log out button at 390px. */}
                <span className="sm:hidden">Profile</span>
                <span className="hidden sm:inline">{user.displayName}</span>
              </Link>
              <button
                type="button"
                onClick={() => void onLogout()}
                className="bb-surface shrink-0 whitespace-nowrap rounded-full border border-slate-300 px-3 py-2 sm:px-3.5 text-sm font-medium text-slate-700 transition duration-200 hover:border-cyan-700/40 hover:text-cyan-800"
              >
                Log out
              </button>
            </>
          ) : (
            <>
              <Link
                to="/login"
                className="whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
              >
                Log in
              </Link>
              <Link
                to="/register"
                className="whitespace-nowrap bb-btn-gloss rounded-full bg-cyan-700 px-4 py-2 text-sm font-semibold text-white transition duration-200 hover:-translate-y-0.5 hover:bg-cyan-800 active:translate-y-0"
              >
                Register
              </Link>
            </>
          )}
          <div ref={mobileMenuRef} className="md:hidden">
            <button
              type="button"
              aria-label="Menu"
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-menu"
              onClick={() => setMobileMenuOpen((open) => !open)}
              className="bb-surface flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-300 text-lg leading-none text-slate-700 transition duration-200 hover:border-cyan-700/40 hover:text-cyan-800"
            >
              <span aria-hidden="true">{mobileMenuOpen ? '✕' : '☰'}</span>
            </button>
            {mobileMenuOpen ? (
              <nav
                id="mobile-menu"
                aria-label="Menu"
                className="bb-surface absolute inset-x-4 top-full z-50 mt-2 flex flex-col rounded-[1.35rem] border border-slate-200/80 p-2 shadow-lift"
              >
                {menuLinks.map((link) => (
                  <Link
                    key={link.to}
                    className="flex items-center justify-between rounded-xl px-4 py-3 text-base font-medium text-slate-700 transition hover:bg-cyan-50 hover:text-cyan-800"
                    to={link.to}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    {link.label}
                    <span aria-hidden="true" className="text-cyan-700">
                      ›
                    </span>
                  </Link>
                ))}
              </nav>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );
}

function BottomNavIcon({ name }: { name: string }): React.ReactElement {
  const paths: Record<string, React.ReactNode> = {
    browse: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m21 21-4.3-4.3" />
      </>
    ),
    'my-listings': (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
    bookings: (
      <>
        <path d="M8 6h13M8 12h13M8 18h13" />
        <path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
      </>
    ),
    saved: <path d="M19.5 12.6 12 20l-7.5-7.4A5 5 0 1 1 12 6.2a5 5 0 1 1 7.5 6.4Z" />,
    profile: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" />
      </>
    ),
    login: (
      <>
        <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
        <path d="m10 17 5-5-5-5M15 12H3" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
    >
      {paths[name]}
    </svg>
  );
}

function MobileBottomNav(): React.ReactElement {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const items =
    user !== null
      ? [
          { key: 'browse', to: '/browse', label: 'Browse', plus: false },
          { key: 'my-listings', to: '/my-listings', label: 'My items', plus: false },
          { key: 'new', to: '/listings/new', label: 'Add item', plus: true },
          { key: 'bookings', to: '/bookings', label: 'Bookings', plus: false },
          { key: 'saved', to: '/saved', label: 'Saved', plus: false },
          { key: 'profile', to: '/profile', label: 'Profile', plus: false },
        ]
      : [
          { key: 'browse', to: '/browse', label: 'Browse', plus: false },
          { key: 'login', to: '/login', label: 'Log in', plus: false },
          { key: 'register', to: '/register', label: 'Join free', plus: true },
        ];
  const activeKey =
    items.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`))?.key ?? null;
  const [setNav, setPill, itemRef, pillVisible] = useLiquidIndicator(activeKey);
  return (
    <nav
      ref={setNav}
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-white/80 bg-white/92 px-1 shadow-[inset_0_1px_0_#fff,0_-8px_20px_-14px_rgb(124_45_18/0.5)] pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <span
        ref={setPill}
        aria-hidden="true"
        className={`bb-liquid-pill bb-btn-gloss pointer-events-none absolute left-0 top-0 rounded-2xl bg-cyan-700 shadow-card ring-1 ring-orange-300/60 ${
          pillVisible ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {items.map((item) => (
        <NavLink
          key={item.key}
          ref={itemRef(item.key)}
          to={item.to}
          className={({ isActive }) =>
            `relative z-10 mx-1 my-1.5 flex flex-1 flex-col items-center gap-0.5 rounded-2xl py-1.5 text-xs transition-colors duration-300 active:scale-95 ${
              isActive ? 'font-semibold text-white' : 'font-medium text-slate-500'
            }`
          }
        >
          {item.plus ? (
            <span
              aria-hidden="true"
              className="bb-btn-gloss flex h-6 w-6 items-center justify-center rounded-full bg-cyan-700 text-base leading-none text-white shadow-card ring-1 ring-orange-300/70"
            >
              +
            </span>
          ) : (
            <BottomNavIcon name={item.key} />
          )}
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** The edit page remounts per listing (keyed by slug): the form
 * keeps per-listing state (prefill guard, the ?created=1 notice)
 * that must reset when the listing changes. Without the key,
 * navigating from /listings/new to /listings/:slug/edit reuses
 * the same component instance and the create notice never shows. */
function EditListingPage(): React.ReactElement {
  const { slug } = useParams();
  return <ListingFormPage key={slug ?? 'edit'} />;
}

function AnnouncementBanner(): React.ReactElement | null {
  const [announcement, setAnnouncement] = useState('');
  const [siteName, setSiteName] = useState('');
  useEffect(() => {
    void settingsApi
      .public()
      .then((settings) => {
        setAnnouncement(settings.announcement ?? '');
        setSiteName(settings.site_display_name ?? '');
        if (settings.site_display_name) document.title = settings.site_display_name;
      })
      .catch(() => undefined);
  }, []);
  if (announcement === '') return null;
  return (
    <div role="status" className="bg-cyan-800 px-4 py-2 text-center text-sm text-white">
      {siteName !== '' ? <strong>{siteName}: </strong> : null}
      {announcement}
    </div>
  );
}

export default function App(): React.ReactElement {
  return (
    <BrowserRouter>
      <HashScroll />
      <AuthProvider>
        <div className="flex min-h-screen flex-col pb-16 text-slate-900 antialiased md:pb-0">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2 focus:text-cyan-800 focus:outline-2"
          >
            Skip to content
          </a>
          <Header />
          <AnnouncementBanner />
          <IdentityReminder />
          <main id="main">
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/browse" element={<BrowsePage />} />
              <Route path="/listings/new" element={<ListingFormPage key="new" />} />
              <Route path="/listings/:slug" element={<ListingDetailPage />} />
              <Route path="/listings/:slug/edit" element={<EditListingPage />} />
              <Route path="/my-listings" element={<MyListingsPage />} />
              <Route path="/bookings" element={<BookingsPage />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/bookings/:id" element={<BookingDetailPage />} />
              <Route path="/bookings/:id/messages" element={<MessagesPage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/confirm-email-change" element={<ConfirmEmailChangePage />} />
              <Route path="/support" element={<SupportPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/profile/password" element={<ChangePasswordPage />} />
              <Route path="/profile/delete" element={<DeleteAccountPage />} />
              <Route path="/users/:id" element={<PublicProfilePage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="/saved" element={<SavedPage />} />
              <Route path="/safety" element={<SafetyPage />} />
              <Route path="/terms" element={<LegalPage />} />
              <Route path="/privacy" element={<LegalPage />} />
              <Route path="/guidelines" element={<LegalPage />} />
              <Route path="/cookies" element={<LegalPage />} />
              <Route
                path="*"
                element={
                  <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
                    <h1 className="text-2xl font-bold">Page not found</h1>
                    <p className="mt-2 text-sm text-slate-600">
                      <Link to="/" className="font-medium text-cyan-700 hover:underline">
                        Back to home
                      </Link>
                    </p>
                  </div>
                }
              />
            </Routes>
          </main>
          <footer className="bb-footer-gloss mt-auto text-stone-300">
            <div className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-12 text-sm text-stone-300 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div>
                <p className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-white">
                  <span
                    aria-hidden="true"
                    className="bb-card-media bb-tile-gloss flex h-9 w-9 items-center justify-center rounded-[0.8rem] text-sm font-extrabold text-white ring-1 ring-cyan-700/40"
                  >
                    B
                  </span>
                  BorrowBox
                </p>
                <p className="mt-2">
                  © {new Date().getFullYear()} BorrowBox — community borrowing platform.
                </p>
              </div>
              <nav aria-label="Legal and safety" className="flex flex-wrap gap-x-4 gap-y-1">
                <Link
                  to="/safety"
                  className="transition duration-200 hover:text-orange-300 hover:underline"
                >
                  Help &amp; safety
                </Link>
                <Link
                  to="/support"
                  className="transition duration-200 hover:text-orange-300 hover:underline"
                >
                  Support
                </Link>
                <Link
                  to="/terms"
                  className="transition duration-200 hover:text-orange-300 hover:underline"
                >
                  Terms
                </Link>
                <Link
                  to="/privacy"
                  className="transition duration-200 hover:text-orange-300 hover:underline"
                >
                  Privacy
                </Link>
                <Link
                  to="/guidelines"
                  className="transition duration-200 hover:text-orange-300 hover:underline"
                >
                  Community guidelines
                </Link>
                <Link
                  to="/cookies"
                  className="transition duration-200 hover:text-orange-300 hover:underline"
                >
                  Cookies
                </Link>
              </nav>
              <p>Borrow and lend with people near you.</p>
            </div>
          </footer>
          <MobileBottomNav />
          <ToastHost />
        </div>
      </AuthProvider>
    </BrowserRouter>
  );
}
