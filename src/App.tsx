import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { CmsProvider } from './lib/cmsContext';
import {
  FIREBASE_PROJECT_ID,
  firebaseConfigError,
  FIRESTORE_DATABASE_ID,
} from './lib/firebase';
import { FirebaseAuthProvider } from './lib/firebaseAuthContext';
import { RouterProvider, useRouter } from './lib/router';
import { usePageMeta } from './lib/seo';
import { AboutPage } from './pages/AboutPage';
import { AdminPortalPage } from './pages/AdminPortalPage';
import { ArtistsPage } from './pages/ArtistsPage';
import { ContactPage } from './pages/ContactPage';
import { EventsPage } from './pages/EventsPage';
import { GateVerificationPage } from './pages/GateVerificationPage';
import { HomePage } from './pages/HomePage';
import { PrivacyPage, RefundPolicyPage, TermsPage } from './pages/LegalPages';
import { MusicPage } from './pages/MusicPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SubmitDemoPage } from './pages/SubmitDemoPage';
import { TicketPage } from './pages/TicketPage';
import { TicketStatusPage } from './pages/TicketStatusPage';

function isAdminSubdomain(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.toLowerCase().startsWith('admin.');
}

function isGateSubdomain(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.toLowerCase().startsWith('tktverif.');
}

function FirebaseConfigurationErrorScreen({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex min-h-screen flex-col items-center justify-center bg-[#0A0A0A] px-6 text-[#F5F5F5]"
    >
      <div className="w-full max-w-lg border border-[#2A2A2A] bg-[#0F0F0F] p-8">
        <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
          CHENAB Media · Configuration Error
        </p>
        <h1 className="mt-3 font-display text-2xl font-medium text-[#F5F5F5]">
          Firebase Configuration Required
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[#CCCCCC]">{message}</p>
        <p className="mt-3 text-xs leading-relaxed text-[#999999]">
          Add <span className="font-mono text-[#CCCCCC]">VITE_FIREBASE_API_KEY</span> to your
          local <span className="font-mono text-[#CCCCCC]">.env.local</span> (or CI/hosting build
          environment) and restart or rebuild the app.
        </p>
        <div className="mt-5 border-t border-[#222222] pt-4 font-mono text-[11px] text-[#888888] space-y-1">
          <p>Project ID: {FIREBASE_PROJECT_ID}</p>
          <p>Firestore Database: {FIRESTORE_DATABASE_ID}</p>
          <p>Required Env Var: VITE_FIREBASE_API_KEY</p>
        </div>
      </div>
    </div>
  );
}

function RouteView() {
  const { pathname } = useRouter();
  const isAdminRoute =
    isAdminSubdomain() || pathname === '/admin' || pathname.startsWith('/admin/');
  const isGateRoute =
    !isAdminRoute && (isGateSubdomain() || pathname === '/gate' || pathname.startsWith('/gate/'));
  usePageMeta(isAdminRoute ? '/admin' : isGateRoute ? '/gate' : pathname);

  const content = isAdminRoute ? (
    <AdminPortalPage />
  ) : isGateRoute ? (
    <GateVerificationPage />
  ) : (
    <div className="flex min-h-screen flex-col bg-[#0A0A0A] text-[#F5F5F5]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:bg-[#F5F5F5] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#0A0A0A]"
      >
        Skip to content
      </a>
      <Navbar />
      <main key={pathname} id="main-content" className="flex-1 animate-chenab-fade">
        {(() => {
          switch (pathname) {
            case '/':
              return <HomePage />;
            case '/music':
              return <MusicPage />;
            case '/artists':
              return <ArtistsPage />;
            case '/about':
              return <AboutPage />;
            case '/events':
              return <EventsPage />;
            case '/submit-demo':
              return <SubmitDemoPage />;
            case '/contact':
              return <ContactPage />;
            case '/privacy':
              return <PrivacyPage />;
            case '/terms':
              return <TermsPage />;
            case '/refund-policy':
              return <RefundPolicyPage />;
            case '/ticket':
              return <TicketPage />;
            case '/ticket/status':
              return <TicketStatusPage />;
            default:
              return <NotFoundPage />;
          }
        })()}
      </main>
      <Footer />
    </div>
  );

  return <CmsProvider deferFetch={isAdminRoute}>{content}</CmsProvider>;
}

export default function App() {
  if (firebaseConfigError) {
    return (
      <ErrorBoundary>
        <FirebaseConfigurationErrorScreen message={firebaseConfigError} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <FirebaseAuthProvider>
        <RouterProvider>
          <RouteView />
        </RouterProvider>
      </FirebaseAuthProvider>
    </ErrorBoundary>
  );
}
