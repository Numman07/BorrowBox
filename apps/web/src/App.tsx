import { useEffect, useRef, useState } from 'react';
import {
  BrowserRouter,
  Link,
  NavLink,
  Route,
  Routes,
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

function Header(): React.ReactElement {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const menuRef = useRef<HTMLDetailsElement>(null);

  // The native <details> menu stays open across route changes
  // unless closed explicitly, covering the page just opened.
  function closeMenu(): void {
    menuRef.current?.removeAttribute('open');
  }

  async function onLogout(): Promise<void> {
    await logout();
    // React Router 7's navigate() returns void | Promise<void>.
    void navigate('/');
  }

  return (
    <header className="sticky top-0 z-40 border-b border-white/80 bg-white/70 shadow-[inset_0_1px_0_#fff,0_1px_0_rgb(234_88_12/0.12),0_22px_48px_-26px_rgb(124_45_18/0.6)] backdrop-blur-2xl backdrop-saturate-[2.2]">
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
          aria-label="Main navigation"
          className="hidden items-center gap-1.5 text-sm font-medium text-slate-600 md:flex"
        >
          <NavLink
            className={({ isActive }) =>
              `rounded-full px-3.5 py-2 transition duration-200 hover:bg-cyan-50 hover:text-cyan-800 ${
                isActive
                  ? 'bb-btn-gloss bg-cyan-700 font-semibold text-white shadow-card ring-1 ring-orange-300/60'
                  : ''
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
                className={({ isActive }) =>
                  `rounded-full px-3.5 py-2 transition duration-200 hover:bg-cyan-50 hover:text-cyan-800 ${
                    isActive
                      ? 'bb-btn-gloss bg-cyan-700 font-semibold text-white shadow-card ring-1 ring-orange-300/60'
                      : ''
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
              <Link
                className="rounded-xl px-3 py-2.5 transition hover:bg-cyan-50 hover:text-cyan-800"
                to="/#categories"
                onClick={closeMenu}
              >
                Categories
              </Link>
              <Link
                className="rounded-xl px-3 py-2.5 transition hover:bg-cyan-50 hover:text-cyan-800"
                to="/#how-it-works"
                onClick={closeMenu}
              >
                How it works
              </Link>
              <Link
                className="rounded-xl px-3 py-2.5 transition hover:bg-cyan-50 hover:text-cyan-800"
                to="/safety"
                onClick={closeMenu}
              >
                Safety
              </Link>
              {user !== null ? (
                <>
                  <Link
                    className="rounded-xl px-3 py-2.5 transition hover:bg-cyan-50 hover:text-cyan-800"
                    to="/my-listings"
                    onClick={closeMenu}
                  >
                    My listings
                  </Link>
                  <Link
                    className="rounded-xl px-3 py-2.5 transition hover:bg-cyan-50 hover:text-cyan-800"
                    to="/calendar"
                    onClick={closeMenu}
                  >
                    Calendar
                  </Link>
                  <Link
                    className="rounded-xl px-3 py-2.5 transition hover:bg-cyan-50 hover:text-cyan-800"
                    to="/saved"
                    onClick={closeMenu}
                  >
                    Saved items
                  </Link>
                  {user.role === 'MODERATOR' || user.role === 'ADMIN' ? (
                    <Link
                      className="rounded-xl px-3 py-2.5 transition hover:bg-cyan-50 hover:text-cyan-800"
                      to="/admin"
                      onClick={closeMenu}
                    >
                      Admin
                    </Link>
                  ) : null}
                </>
              ) : null}
            </div>
          </details>
        </nav>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 sm:flex-none sm:gap-3">
          <NotificationsBell />
          {user !== null ? (
            <>
              <Link
                to="/profile"
                className="max-w-28 truncate whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 sm:max-w-none"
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
                className="bb-surface shrink-0 whitespace-nowrap rounded-full border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 transition duration-200 hover:border-cyan-700/40 hover:text-cyan-800"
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
        </div>
      </div>
    </header>
  );
}

function MobileBottomNav(): React.ReactElement {
  const { user } = useAuth();
  const itemClass = ({ isActive }: { isActive: boolean }): string =>
    `mx-1 my-1.5 flex flex-1 flex-col items-center gap-0.5 rounded-2xl py-1.5 text-xs font-medium transition duration-200 active:scale-95 ${
      isActive
        ? 'bb-btn-gloss bg-cyan-700 font-semibold text-white shadow-card ring-1 ring-orange-300/60'
        : 'text-slate-500'
    }`;
  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-white/80 bg-white/75 px-1 shadow-[inset_0_1px_0_#fff,0_-18px_44px_-24px_rgb(124_45_18/0.65)] backdrop-blur-2xl backdrop-saturate-[2.2] pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <NavLink to="/browse" className={itemClass}>
        <span aria-hidden="true" className="text-base leading-none">
          ⌕
        </span>
        Browse
      </NavLink>
      {user !== null ? (
        <>
          <NavLink to="/my-listings" className={itemClass}>
            <span aria-hidden="true" className="text-base leading-none">
              ▦
            </span>
            My items
          </NavLink>
          <NavLink to="/listings/new" className={itemClass}>
            <span
              aria-hidden="true"
              className="flex h-6 w-6 items-center justify-center bb-btn-gloss rounded-full bg-cyan-700 text-base leading-none text-white shadow-card ring-1 ring-orange-300/70"
            >
              +
            </span>
            Add item
          </NavLink>
          <NavLink to="/bookings" className={itemClass}>
            <span aria-hidden="true" className="text-base leading-none">
              ▤
            </span>
            Bookings
          </NavLink>
          <NavLink to="/saved" className={itemClass}>
            <span aria-hidden="true" className="text-base leading-none">
              ♥
            </span>
            Saved
          </NavLink>
          <NavLink to="/profile" className={itemClass}>
            <span aria-hidden="true" className="text-base leading-none">
              ●
            </span>
            Profile
          </NavLink>
        </>
      ) : (
        <>
          <NavLink to="/login" className={itemClass}>
            <span aria-hidden="true" className="text-base leading-none">
              →
            </span>
            Log in
          </NavLink>
          <NavLink to="/register" className={itemClass}>
            <span
              aria-hidden="true"
              className="flex h-6 w-6 items-center justify-center bb-btn-gloss rounded-full bg-cyan-700 text-base leading-none text-white shadow-card ring-1 ring-orange-300/70"
            >
              +
            </span>
            Join free
          </NavLink>
        </>
      )}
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
                    className="bb-tile-gloss flex h-8 w-8 items-center justify-center rounded-[0.7rem] bg-orange-600 text-sm font-extrabold text-white ring-1 ring-orange-400/50"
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
