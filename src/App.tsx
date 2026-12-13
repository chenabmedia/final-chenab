import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { RouterProvider, useRouter } from './lib/router';
import { usePageMeta } from './lib/seo';
import { AboutPage } from './pages/AboutPage';
import { ArtistsPage } from './pages/ArtistsPage';
import { ContactPage } from './pages/ContactPage';
import { EventsPage } from './pages/EventsPage';
import { HomePage } from './pages/HomePage';
import { PrivacyPage, RefundPolicyPage, TermsPage } from './pages/LegalPages';
import { MusicPage } from './pages/MusicPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SubmitDemoPage } from './pages/SubmitDemoPage';
import { TicketPage } from './pages/TicketPage';

function RouteView() {
  const { pathname } = useRouter();
  usePageMeta(pathname);

  const renderPage = () => {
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
      default:
        return <NotFoundPage />;
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#0A0A0A] text-[#F5F5F5]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:bg-[#F5F5F5] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#0A0A0A]"
      >
        Skip to content
      </a>
      <Navbar />
      <main id="main-content" className="flex-1">
        {renderPage()}
      </main>
      <Footer />
    </div>
  );
}

export default function App() {
  return (
    <RouterProvider>
      <RouteView />
    </RouterProvider>
  );
}
