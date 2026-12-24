/**
 * App.jsx
 * -----------------------------------------------------------------------------
 * Root Application Entrypoint & Client-Side Routing Table.
 * 
 * Features:
 * - ErrorBoundary for catching rendering runtime errors.
 * - Global ThemeProvider wrapper enabling synchronized dark/light switching across all pages.
 * - Normalized pathname router supporting both lowercase and capitalized URLs.
 * -----------------------------------------------------------------------------
 */

import { useEffect } from 'react';

import { ErrorBoundary } from './components/ErrorBoundary';
import { ThemeProvider } from './components/ThemeContext'; // <-- Global theme provider
import { AuthProvider } from './components/AuthContext';    // <-- Who is signed in (S5)
import { RequireAccount } from './components/RequireAccount';
import PwaStatus from './components/PwaStatus';                // <-- Offline / new-version notes
import UnlockDialog from './components/UnlockDialog';          // <-- Sync password, when text is locked (S3)
import AskDialog from './components/AskDialog';                // <-- "Are you sure?", before deleting

import { laterPage, loadTheRest } from './components/laterPage';

// Custom lightweight router hook
import { usePathname } from './router';

import LandingPage from './pages/LandingPage';

// The front page comes with the app; every other page is loaded when it is opened.
// They are fetched ahead in this order, once the browser has nothing else to do.
const LogIn = laterPage(() => import('./pages/LogIn'));
const SignUp = laterPage(() => import('./pages/SignUp'));
const Dashboard = laterPage(() => import('./pages/Dashboard'));
const MyDocuments = laterPage(() => import('./pages/MyDocuments'));
const Editor = laterPage(() => import('./pages/Editor'));
const CreateDocument = laterPage(() => import('./pages/CreateDocument'));
const CreateFolder = laterPage(() => import('./pages/CreateFolder'));
const UploadDocument = laterPage(() => import('./pages/UploadDocument'));
const Edit = laterPage(() => import('./pages/Edit'));
const VersionHistory = laterPage(() => import('./pages/Version'));
const Share = laterPage(() => import('./pages/Share'));
const SharedDocument = laterPage(() => import('./pages/SharedDocument')); // <-- One document another account shared (S9)
const LinkedDocument = laterPage(() => import('./pages/LinkedDocument')); // <-- The same, opened with a link and no account (S9)
const Settings = laterPage(() => import('./pages/Settings'));
const Storage = laterPage(() => import('./pages/Storage'));
const Help = laterPage(() => import('./pages/Help'));
const Features = laterPage(() => import('./pages/Features'));
const Pricing = laterPage(() => import('./pages/Pricing'));
const ForgotPassword = laterPage(() => import('./pages/ForgotPassword'));
const FinishSignIn = laterPage(() => import('./pages/FinishSignIn'));
const SetPassword = laterPage(() => import('./pages/SetPassword'));
const NotFound = laterPage(() => import('./pages/NotFound'));

/* What each page is called in the browser tab. Never a document's own title:
   tabs are readable over a shoulder, which is what Privacy mode is for. */
const PAGE_TITLES = {
  '/signup': 'Create an account',
  '/login': 'Sign in',
  '/forgot-password': 'Reset your password',
  '/reset-password': 'Reset your password',
  '/finish-sign-in': 'Signing in',
  '/finish-signin': 'Signing in',
  '/features': 'Features',
  '/pricing': 'Subscription',
  '/subscription': 'Subscription',
  '/help': 'Help and guide',
  '/help-and-guide': 'Help and guide',
  '/dashboard': 'Dashboard',
  '/set-password': 'Your password',
  '/documents': 'My documents',
  '/my-documents': 'My documents',
  '/editor': 'Editor',
  '/version': 'Version history',
  '/version-history': 'Version history',
  '/create-document': 'New document',
  '/createdocument': 'New document',
  '/create-folder': 'New folder',
  '/createfolder': 'New folder',
  '/settings': 'Settings',
  '/storage': 'Storage',
  '/upload': 'Upload',
  '/upload-document': 'Upload',
  '/share': 'Share document',
  '/share-document': 'Share document',
  '/shared': 'Shared document',
  '/read': 'Shared document',
  '/edit': 'Choose a document',
  '/select-document': 'Choose a document',
};

function Router() {
  const rawPathname = usePathname();

  // Normalize pathname: convert to lowercase and strip trailing slashes to prevent 404s
  const pathname = rawPathname ? rawPathname.toLowerCase().replace(/\/$/, '') || '/' : '/';

  useEffect(() => {
    const name = pathname === '/' ? '' : PAGE_TITLES[pathname] ?? 'Page not found';
    document.title = name ? `${name} · DocuMend` : 'DocuMend';
  }, [pathname]);

  // Public & Auth Routes
  if (pathname === '/' || pathname === '') return <LandingPage />;
  if (pathname === '/signup') return <SignUp />;
  if (pathname === '/login') return <LogIn />;
  if (pathname === '/forgot-password' || pathname === '/reset-password') return <ForgotPassword />;
  // Where the emailed sign-in link lands. It signs the reader in and moves on
  // to /dashboard, so the login form is never shown to someone who just
  // clicked their own link.
  if (pathname === '/finish-sign-in' || pathname === '/finish-signin') return <FinishSignIn />;

  // Pages anyone may read, account or not.
  if (pathname === '/features') return <Features />;
  if (pathname === '/pricing' || pathname === '/subscription') return <Pricing />;
  if (pathname === '/help' || pathname === '/help-and-guide') return <Help />;
  if (pathname === '/read') return <LinkedDocument />; // the link itself says who may read

  // Everything below is the workspace: it needs an account.
  const page = workspaceRoute(pathname);
  page.type.load(); // while the account is still being checked
  return <RequireAccount>{page}</RequireAccount>;
}

/** The pages behind the sign-in wall. */
function workspaceRoute(pathname) {

  // Workspace Protected Routes
  if (pathname === '/dashboard') return <Dashboard />;
  // The end of "Forgot password?": the emailed link signs them in, then sends
  // them here to choose a new one.
  if (pathname === '/set-password') return <SetPassword />;
  if (pathname === '/documents' || pathname === '/my-documents') return <MyDocuments />;
  if (pathname === '/editor') return <Editor />;
  if (pathname === '/version' || pathname === '/version-history') return <VersionHistory />;
  if (pathname === '/create-document' || pathname === '/createdocument') return <CreateDocument />; // <-- Add route
  if (pathname === '/create-folder' || pathname === '/createfolder') return <CreateFolder />;
  if (pathname === '/settings') return <Settings />;
  if (pathname === '/storage') return <Storage />;
  if (pathname === '/upload' || pathname === '/upload-document') return <UploadDocument />;
  if (pathname === '/share' || pathname === '/share-document') return <Share />;
  if (pathname === '/shared') return <SharedDocument />;
  if (pathname === '/edit' || pathname === '/select-document') return <Edit />;

  // Fallback 404
  return <NotFound />;
}

function App() {
  useEffect(loadTheRest, []);

  return (
    <ErrorBoundary>
      {/* ThemeProvider supplies the global dark/light state to all routed pages */}
      <ThemeProvider>
        <AuthProvider>
          <Router />
          <UnlockDialog />
          <AskDialog />
          <PwaStatus />
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;