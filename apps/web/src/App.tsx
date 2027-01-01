import { useEffect, useState } from 'react';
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
import { checkApiHealth, settingsApi } from './lib/api';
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

type ApiStatus = 'checking' | 'online' | 'offline';

function ApiStatusBadge({ status }: { status: ApiStatus }): React.ReactElement {
  const label =
    status === 'online' ? 'API online' : status === 'offline' ? 'API offline' : 'Checking API…';
  const dotClass =
    status === 'online' ? 'bg-emerald-500' : status === 'offline' ? 'bg-red-500' : 'bg-amber-500';
  return (
    <span
      className="inline-flex shrink-0 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700"
      role="status"
      aria-live="polite"
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
      {/* The label is screen-reader-only on phones (correction
          D4): the full "API online" pill squeezed the account
          header at 390px. */}
      <span className="sr-only sm:not-sr-only">{label}</span>
    </span>
  );
}

function Header(): React.ReactElement {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking');

  useEffect(() => {
    let cancelled = false;
    void checkApiHealth().then((online) => {
      if (!cancelled) setApiStatus(online ? 'online' : 'offline');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onLogout(): Promise<void> {
    await logout();
    // React Router 7's navigate() returns void | Promise<void>.
    void navigate('/');
  }

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link
          to="/"
          aria-label="BorrowBox home"
          className="flex shrink-0 items-center gap-2 text-xl font-bold tracking-tight"
        >
          <span
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-700 text-base font-bold text-white"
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
          className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex"
        >
          <Link className="hover:text-cyan-800" to="/browse">
            Browse
          </Link>
          <a className="hover:text-cyan-800" href="/#categories">
            Categories
          </a>
          <a className="hover:text-cyan-800" href="/#how-it-works">
            How it works
          </a>
          <Link className="hover:text-cyan-800" to="/safety">
            Safety
          </Link>
          {user !== null ? (
            <>
              <Link className="hover:text-cyan-800" to="/my-listings">
                My listings
              </Link>
              <Link className="hover:text-cyan-800" to="/bookings">
                My bookings
              </Link>
              <Link className="hover:text-cyan-800" to="/calendar">
                Calendar
              </Link>
              <Link className="hover:text-cyan-800" to="/saved">
                Saved items
              </Link>
              {user.role === 'MODERATOR' || user.role === 'ADMIN' ? (
                <Link className="hover:text-cyan-800" to="/admin">
                  Admin
                </Link>
              ) : null}
            </>
          ) : null}
        </nav>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 sm:flex-none sm:gap-3">
          <NotificationsBell />
          {user !== null ? (
            <>
              <Link
                to="/profile"
                className="max-w-28 truncate whitespace-nowrap rounded-lg px-2 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 sm:max-w-none sm:px-3"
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
                className="shrink-0 whitespace-nowrap rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                Log out
              </button>
            </>
          ) : (
            <>
              <Link
                to="/login"
                className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                Log in
              </Link>
              <Link
                to="/register"
                className="whitespace-nowrap rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold text-white hover:bg-cyan-800"
              >
                Register
              </Link>
            </>
          )}
          {apiStatus === 'offline' ? <ApiStatusBadge status={apiStatus} /> : null}
        </div>
      </div>
    </header>
  );
}

function MobileBottomNav(): React.ReactElement {
  const { user } = useAuth();
  const itemClass = ({ isActive }: { isActive: boolean }): string =>
    `flex flex-1 flex-col items-center gap-0.5 py-2 text-xs font-medium ${
      isActive ? 'text-cyan-800' : 'text-slate-600'
    }`;
  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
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
              className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-700 text-base leading-none text-white"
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
              className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-700 text-base leading-none text-white"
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
      <AuthProvider>
        <div className="min-h-screen bg-slate-50 pb-16 text-slate-900 antialiased md:pb-0">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2 focus:text-cyan-800 focus:outline-2"
          >
            Skip to content
          </a>
          <Header />
          <AnnouncementBanner />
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
          <footer className="border-t border-slate-200 bg-white">
            <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <p>© 2026 BorrowBox — community borrowing platform.</p>
              <nav aria-label="Legal and safety" className="flex flex-wrap gap-x-4 gap-y-1">
                <Link to="/safety" className="hover:text-cyan-800 hover:underline">
                  Help &amp; safety
                </Link>
                <Link to="/support" className="hover:text-cyan-800 hover:underline">
                  Support
                </Link>
                <Link to="/terms" className="hover:text-cyan-800 hover:underline">
                  Terms
                </Link>
                <Link to="/privacy" className="hover:text-cyan-800 hover:underline">
                  Privacy
                </Link>
                <Link to="/guidelines" className="hover:text-cyan-800 hover:underline">
                  Community guidelines
                </Link>
                <Link to="/cookies" className="hover:text-cyan-800 hover:underline">
                  Cookies
                </Link>
              </nav>
              <p>Free and open-source. No paid service is required to run it.</p>
            </div>
          </footer>
          <MobileBottomNav />
          <ToastHost />
        </div>
      </AuthProvider>
    </BrowserRouter>
  );
}
