import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  CreditCard,
  Database,
  Disc3,
  ExternalLink,
  Globe,
  Images,
  Inbox,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  RefreshCw,
  Send,
  Shield,
  ShieldCheck,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import {
  AdminDashboardSection,
  type AdminModuleTab,
} from '../components/admin/AdminDashboardSection';
import { AdminGovernanceSection } from '../components/admin/AdminGovernanceSection';
import { ArtistsManagerSection } from '../components/admin/ArtistsManagerSection';
import { CmsEditorsSection } from '../components/admin/CmsEditorsSection';
import { EventsManagerSection } from '../components/admin/EventsManagerSection';
import { MediaLibrarySection } from '../components/admin/MediaLibrarySection';
import { PaymentManagementSection } from '../components/admin/PaymentManagementSection';
import { ReleasesManagerSection } from '../components/admin/ReleasesManagerSection';
import { TicketManagementSection } from '../components/admin/TicketManagementSection';
import {
  fetchAdminBackendStatus,
  fetchAdminWorkspace,
  fetchMigrationDryRun,
  publishLiveCms,
  runNonDestructiveMigration,
} from '../lib/adminApi';
import { getAdminBackendConfigError } from '../lib/apiUrl';
import { useCms } from '../lib/cmsContext';
import { FIREBASE_PROJECT_ID } from '../lib/firebase';
import { useFirebaseAuth } from '../lib/firebaseAuthContext';
import type { ClientAdminActor } from '../lib/firestoreClient';
import {
  calculateMobileMenuTop,
  DEFAULT_MOBILE_HEADER_HEIGHT,
  useBodyScrollLock,
} from '../lib/mobileMenu';
import { Link } from '../lib/router';
import type {
  AdminAccount,
  AdminAuthStatus,
  AuditLogEntry,
  CmsState,
  DemoSubmissionEntry,
  MediaItem,
  MigrationDryRunReport,
  MigrationSummary,
  PaymentTransactionRecord,
  PublishStatus,
  TicketOrderRecord,
} from '../types/media';

type SecuritySubTab = 'admins' | 'audit' | 'system';

interface AdminNavGroup {
  groupLabel: string;
  items: Array<{
    id: AdminModuleTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    subTab?: SecuritySubTab;
  }>;
}

const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    groupLabel: 'OVERVIEW',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    ],
  },
  {
    groupLabel: 'CATALOGUE',
    items: [
      { id: 'releases', label: 'Releases & Music', icon: Disc3 },
      { id: 'artists', label: 'Artists', icon: Users },
    ],
  },
  {
    groupLabel: 'OPERATIONS',
    items: [
      { id: 'events', label: 'Events & Shows', icon: Calendar },
      { id: 'tickets', label: 'Ticketing', icon: Ticket },
      { id: 'payments', label: 'Orders & Payments', icon: CreditCard },
    ],
  },
  {
    groupLabel: 'ARTIST RELATIONS',
    items: [
      { id: 'demos', label: 'Demo Submissions', icon: Inbox },
    ],
  },
  {
    groupLabel: 'WEBSITE',
    items: [
      { id: 'cms', label: 'Website Content', icon: Globe },
      { id: 'media', label: 'Media Library', icon: Images },
    ],
  },
  {
    groupLabel: 'SYSTEM',
    items: [
      { id: 'security', label: 'Users & Roles', icon: Users, subTab: 'admins' },
      { id: 'security', label: 'Audit Logs', icon: Shield, subTab: 'audit' },
      { id: 'security', label: 'System Settings', icon: Database, subTab: 'system' },
    ],
  },
];

function getPublicSiteHref(): string {
  if (typeof window !== 'undefined' && window.location.hostname.toLowerCase().startsWith('admin.')) {
    return 'https://chenabmedia.in/';
  }
  return '/';
}

function createEmptyAuthenticCmsState(): CmsState {
  return {
    homepageHero: {
      mediaId: '',
      imageUrl: '',
      alt: '',
    },
    aboutVisual: {
      mediaId: '',
      imageUrl: '',
      alt: '',
      caption: '',
    },
    promotionalGraphics: [],
    releases: [],
    artists: [],
    events: [],
    ticketedEvent: {
      id: 'chenab-live-event',
      title: '',
      subtitle: '',
      date: '',
      doorsOpen: '',
      venueName: '',
      venueAddress: '',
      ageRestriction: '',
      posterImage: '',
      bookingNotes: [],
      categories: [],
      isSamplePlaceholder: false,
    },
    publishStatus: 'draft',
    updatedAt: '',
  };
}

export function AdminPortalPage() {
  const { refreshCms } = useCms();
  const {
    user,
    authReady,
    isAuthorizedAdmin,
    adminRole,
    authError,
    signingIn,
    signInWithGoogle,
    signOutUser,
    getIdToken,
  } = useFirebaseAuth();

  const [backendStatus, setBackendStatus] = useState<AdminAuthStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Admin workspace state (never seeded from sampleCatalog.ts)
  const [activeTab, setActiveTab] = useState<AdminModuleTab>('dashboard');
  const [securitySubTab, setSecuritySubTab] = useState<SecuritySubTab>('admins');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [adminMenuTop, setAdminMenuTop] = useState(DEFAULT_MOBILE_HEADER_HEIGHT);
  const adminMobileHeaderRef = useRef<HTMLDivElement | null>(null);
  const adminSidebarRef = useRef<HTMLElement | null>(null);
  const adminToggleButtonRef = useRef<HTMLButtonElement | null>(null);

  const updateAdminMenuTop = useCallback(() => {
    setAdminMenuTop(
      calculateMobileMenuTop(adminMobileHeaderRef.current?.getBoundingClientRect().bottom),
    );
  }, []);

  useBodyScrollLock(mobileNavOpen);

  useLayoutEffect(() => {
    if (!mobileNavOpen) return;
    updateAdminMenuTop();
  }, [mobileNavOpen, updateAdminMenuTop]);

  useEffect(() => {
    if (!mobileNavOpen) return;

    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        setMobileNavOpen(false);
        return;
      }
      updateAdminMenuTop();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
        adminToggleButtonRef.current?.focus();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (adminSidebarRef.current?.contains(target)) return;
      if (adminToggleButtonRef.current?.contains(target)) return;
      setMobileNavOpen(false);
    };

    window.addEventListener('resize', handleResize);
    window.visualViewport?.addEventListener('resize', handleResize);
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [mobileNavOpen, updateAdminMenuTop]);
  const [draftCms, setDraftCms] = useState<CmsState>(() => createEmptyAuthenticCmsState());
  const [publishedCms, setPublishedCms] = useState<CmsState | null>(null);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [demoSubmissions, setDemoSubmissions] = useState<DemoSubmissionEntry[]>([]);
  const [ticketOrders, setTicketOrders] = useState<TicketOrderRecord[]>([]);
  const [paymentTransactions, setPaymentTransactions] = useState<PaymentTransactionRecord[]>([]);
  const [admins, setAdmins] = useState<AdminAccount[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [workspaceVia, setWorkspaceVia] = useState<'admin-sdk' | 'client-sdk' | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  // Publish & 2-step dry-run migration actions
  const [publishing, setPublishing] = useState(false);
  const [publishNotice, setPublishNotice] = useState<string | null>(null);
  const [hasUnpublishedChanges, setHasUnpublishedChanges] = useState(false);
  const [dryRunLoading, setDryRunLoading] = useState(false);
  const [dryRunReport, setDryRunReport] = useState<MigrationDryRunReport | null>(null);
  const [migrationConfirmed, setMigrationConfirmed] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationSummary, setMigrationSummary] = useState<MigrationSummary | null>(null);

  const actor: ClientAdminActor | null = useMemo(() => {
    if (!user || !isAuthorizedAdmin || !adminRole) return null;
    return {
      uid: user.uid,
      email: (user.email ?? '').toLowerCase(),
      displayName: user.displayName || user.email || 'CHENAB Admin',
      role: adminRole,
    };
  }, [user, isAuthorizedAdmin, adminRole]);

  const backendConfigError = useMemo(() => getAdminBackendConfigError(), []);

  const loadBackendStatus = useCallback(async () => {
    if (backendConfigError) {
      setStatusError(backendConfigError);
      return;
    }
    try {
      const token = user ? await getIdToken() : null;
      const status = await fetchAdminBackendStatus(token);
      setBackendStatus(status);
      setStatusError(null);
    } catch (error) {
      setStatusError(
        error instanceof Error && error.message
          ? error.message
          : 'Unable to reach CHENAB Admin backend API.'
      );
    }
  }, [backendConfigError, user, getIdToken]);

  const loadWorkspace = useCallback(async () => {
    if (backendConfigError) {
      setWorkspaceError(backendConfigError);
      return;
    }
    if (!user || !isAuthorizedAdmin) return;
    setLoadingWorkspace(true);
    setWorkspaceError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Unable to retrieve Firebase ID token.');
      const workspace = await fetchAdminWorkspace(token);
      setDraftCms(workspace.draftCms ?? createEmptyAuthenticCmsState());
      setPublishedCms(workspace.publishedCms);
      setMediaItems(workspace.mediaItems);
      setDemoSubmissions(workspace.demoSubmissions);
      setTicketOrders(workspace.ticketOrders ?? []);
      setPaymentTransactions(workspace.paymentTransactions ?? []);
      setAdmins(workspace.admins);
      setAuditLogs(workspace.auditLogs);
      setWorkspaceVia(workspace.via);
      setHasUnpublishedChanges(
        Boolean(
          workspace.draftCms &&
            workspace.publishedCms &&
            workspace.draftCms.updatedAt &&
            workspace.publishedCms.publishedAt &&
            workspace.draftCms.updatedAt > workspace.publishedCms.publishedAt
        )
      );
    } catch (error) {
      setWorkspaceError(
        error instanceof Error ? error.message : 'Failed to load Firestore workspace.'
      );
    } finally {
      setLoadingWorkspace(false);
    }
  }, [backendConfigError, user, isAuthorizedAdmin, getIdToken]);

  useEffect(() => {
    if (!authReady) return;
    void loadBackendStatus();
  }, [authReady, loadBackendStatus]);

  useEffect(() => {
    if (!authReady || !user || !isAuthorizedAdmin) return;
    void loadWorkspace();
  }, [authReady, user, isAuthorizedAdmin, loadWorkspace]);

  const handleDraftSaved = (nextCms: CmsState) => {
    setDraftCms(nextCms);
    setHasUnpublishedChanges(true);
    setPublishNotice('Saved to Firestore draft. Click Publish Live to update public pages.');
  };

  const handleEntitySaved = (
    nextCms: CmsState,
    meta: { entityLabel: string; publishStatus: PublishStatus; refreshPublic: boolean }
  ) => {
    setDraftCms(nextCms);
    if (meta.refreshPublic) {
      setPublishedCms((prev) => ({
        ...(prev ?? {
          ...nextCms,
          releases: [],
          artists: [],
          events: [],
          publishStatus: 'published',
        }),
        releases: nextCms.releases.filter((r) => r.publishStatus === 'published'),
        artists: nextCms.artists.filter((a) => a.publishStatus === 'published'),
        events: nextCms.events.filter((e) => e.publishStatus === 'published'),
      }));
      void loadWorkspace();
      void refreshCms();
      setPublishNotice(
        meta.publishStatus === 'published'
          ? `Published ${meta.entityLabel} live to Firestore.`
          : `Updated ${meta.entityLabel} (${meta.publishStatus}) and refreshed live catalogue.`
      );
    } else {
      setHasUnpublishedChanges(true);
      setPublishNotice(
        meta.publishStatus === 'archived'
          ? `Archived ${meta.entityLabel} in Firestore.`
          : `Saved ${meta.entityLabel} to Firestore draft.`
      );
    }
  };

  const handlePublishLive = async () => {
    if (!actor || (actor.role !== 'super_admin' && actor.role !== 'admin')) return;
    setPublishing(true);
    setPublishNotice(null);
    setWorkspaceError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await publishLiveCms(token, actor, draftCms);
      setHasUnpublishedChanges(false);
      await loadWorkspace();
      void refreshCms();
      setPublishNotice(
        'Published live to Firestore. Public pages now reflect the latest changes without rebuilding.'
      );
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : 'Publish failed.');
    } finally {
      setPublishing(false);
    }
  };

  const handleRunMigrationDryRun = async () => {
    if (!actor || (actor.role !== 'super_admin' && actor.role !== 'admin')) return;
    setDryRunLoading(true);
    setMigrationConfirmed(false);
    setMigrationSummary(null);
    setWorkspaceError(null);
    try {
      const token = await getTokenOrThrow(getIdToken);
      const report = await fetchMigrationDryRun(token, actor);
      setDryRunReport(report);
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : 'Migration dry-run failed.');
    } finally {
      setDryRunLoading(false);
    }
  };

  const handleRunMigration = async () => {
    if (
      !actor ||
      (actor.role !== 'super_admin' && actor.role !== 'admin') ||
      !dryRunReport ||
      !migrationConfirmed ||
      dryRunReport.totalWouldCreate === 0
    ) {
      return;
    }
    setMigrating(true);
    setWorkspaceError(null);
    try {
      const token = await getTokenOrThrow(getIdToken);
      const summary = await runNonDestructiveMigration(token, actor, true);
      setMigrationSummary(summary);
      setMigrationConfirmed(false);
      await loadWorkspace();
      void refreshCms();
      const refreshedReport = await fetchMigrationDryRun(token, actor);
      setDryRunReport(refreshedReport);
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : 'Migration failed.');
    } finally {
      setMigrating(false);
    }
  };

  const handleLibraryChanged = (nextItems: MediaItem[], refreshAll?: boolean) => {
    setMediaItems(nextItems);
    if (refreshAll) {
      void Promise.all([loadWorkspace(), refreshCms()]);
    }
  };

  const publicSiteHref = getPublicSiteHref();
  const isExternalPublicLink = publicSiteHref.startsWith('http');

  if (backendConfigError) {
    return (
      <section className="flex min-h-screen flex-col justify-center bg-[#0A0A0A] px-6 py-16">
        <div
          role="alert"
          className="mx-auto w-full max-w-lg border border-[#3A3A3A] bg-[#0D0D0D] p-8 sm:p-10"
        >
          <div className="flex items-center justify-between border-b border-[#222222] pb-5">
            <div>
              <p className="font-display text-sm font-semibold tracking-[0.26em] text-[#F5F5F5]">
                CHENAB
              </p>
              <p className="mt-1 font-mono text-[11px] text-[#888888]">
                Admin Backend Configuration Error
              </p>
            </div>
            <Lock className="h-4 w-4 text-[#888888]" aria-hidden="true" />
          </div>

          <h1 className="mt-6 font-display text-2xl font-medium text-[#F5F5F5]">
            Express API URL Required
          </h1>
          <p className="mt-3 text-xs leading-relaxed text-[#CCCCCC]">{backendConfigError}</p>
          <div className="mt-5 border-t border-[#222222] pt-4 font-mono text-[11px] text-[#888888] space-y-1">
            <p>Firebase Project: {FIREBASE_PROJECT_ID}</p>
            <p>Required Env Var: VITE_API_BASE_URL</p>
          </div>
          <div className="mt-6 border-t border-[#222222] pt-5 text-xs text-[#888888]">
            {isExternalPublicLink ? (
              <a href={publicSiteHref} className="hover:text-[#F5F5F5]">
                ← Return to chenabmedia.in
              </a>
            ) : (
              <Link href="/" className="hover:text-[#F5F5F5]">
                ← Return to chenabmedia.in
              </Link>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (!authReady) {
    return (
      <section className="mx-auto flex min-h-screen max-w-md flex-col justify-center bg-[#0A0A0A] px-6 py-24">
        <p className="font-mono text-xs tracking-[0.2em] text-[#888888] uppercase">
          CHENAB ADMIN PORTAL
        </p>
        <p className="mt-3 text-sm text-[#999999]">Verifying Firebase Authentication session...</p>
      </section>
    );
  }

  // Unauthenticated Sign-In Gate (Google Firebase Auth — No Public Registration)
  if (!user) {
    return (
      <section className="flex min-h-screen flex-col justify-center bg-[#0A0A0A] px-6 py-16">
        <div className="mx-auto w-full max-w-md border border-[#242424] bg-[#0D0D0D] p-8 sm:p-10">
          <div className="flex items-center justify-between border-b border-[#222222] pb-5">
            <div>
              <p className="font-display text-sm font-semibold tracking-[0.26em] text-[#F5F5F5]">
                CHENAB
              </p>
              <p className="mt-1 font-mono text-[11px] text-[#888888]">admin.chenabmedia.in</p>
            </div>
            <Lock className="h-4 w-4 text-[#888888]" aria-hidden="true" />
          </div>

          <h1 className="mt-6 font-display text-2xl font-medium text-[#F5F5F5]">
            Administrator Sign In
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-[#999999]">
            Sign in with an authorized CHENAB Media Google account to access Cloud Firestore CMS
            drafts, live publishing, and the integrated ImageKit Media Library.
          </p>

          {authError || statusError ? (
            <p
              role="alert"
              className="mt-5 border border-[#3A3A3A] bg-[#141414] p-3 text-xs text-[#F5F5F5]"
            >
              {authError || statusError}
            </p>
          ) : null}

          <button
            type="button"
            disabled={signingIn}
            onClick={() => void signInWithGoogle()}
            className="mt-7 w-full min-h-[48px] bg-[#F5F5F5] px-6 py-3 text-xs font-semibold tracking-[0.16em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {signingIn ? 'Opening Google Sign-In...' : 'Sign In With Google'}
          </button>

          <p className="mt-4 text-[11px] leading-relaxed text-[#777777]">
            Public administrator registration is disabled. Access is verified via Firebase
            Authentication and role-based Firestore permissions on project{' '}
            <span className="font-mono text-[#AAAAAA]">
              {backendStatus?.projectId ?? FIREBASE_PROJECT_ID}
            </span>
            .
          </p>

          <div className="mt-8 border-t border-[#222222] pt-5 flex items-center justify-between text-xs text-[#888888]">
            {isExternalPublicLink ? (
              <a href={publicSiteHref} className="hover:text-[#F5F5F5]">
                ← Return to chenabmedia.in
              </a>
            ) : (
              <Link href="/" className="hover:text-[#F5F5F5]">
                ← Return to chenabmedia.in
              </Link>
            )}
            <span className="font-mono text-[10px]">
              {backendStatus?.imagekitConfigured ? 'ImageKit Live' : 'ImageKit Env Pending'}
            </span>
          </div>
        </div>
      </section>
    );
  }

  // Signed in with Google, but NOT an authorized CHENAB administrator
  if (!isAuthorizedAdmin || !actor) {
    return (
      <section className="flex min-h-screen flex-col justify-center bg-[#0A0A0A] px-6 py-16">
        <div className="mx-auto w-full max-w-md border border-[#242424] bg-[#0D0D0D] p-8 sm:p-10">
          <div className="flex items-center justify-between border-b border-[#222222] pb-5">
            <div>
              <p className="font-display text-sm font-semibold tracking-[0.26em] text-[#F5F5F5]">
                CHENAB
              </p>
              <p className="mt-1 font-mono text-[11px] text-[#888888]">Access Restricted</p>
            </div>
            <Lock className="h-4 w-4 text-[#888888]" aria-hidden="true" />
          </div>

          <h1 className="mt-6 font-display text-2xl font-medium text-[#F5F5F5]">
            Unauthorized Account
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-[#999999]">
            You are signed in as{' '}
            <span className="font-mono text-[#F5F5F5]">{user.email}</span>, which is not on the
            authorized administrator roster for CHENAB Media.
          </p>
          <p className="mt-3 font-mono text-[11px] text-[#777777] break-all">
            Firebase UID: {user.uid}
          </p>

          <div className="mt-6 flex flex-col gap-3">
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="w-full min-h-[44px] bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90"
            >
              Sign Out &amp; Switch Account
            </button>
            {isExternalPublicLink ? (
              <a
                href={publicSiteHref}
                className="flex min-h-[42px] items-center justify-center border border-[#2A2A2A] px-5 py-2 text-xs text-[#CCCCCC] hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
              >
                Return to chenabmedia.in
              </a>
            ) : (
              <Link
                href="/"
                className="flex min-h-[42px] items-center justify-center border border-[#2A2A2A] px-5 py-2 text-xs text-[#CCCCCC] hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
              >
                Return to chenabmedia.in
              </Link>
            )}
          </div>
        </div>
      </section>
    );
  }

  const canPublish = actor.role === 'super_admin' || actor.role === 'admin';
  const firestoreIsEmpty = !publishedCms && mediaItems.length === 0;

  const adminViewportUnit =
    typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('height', '100dvh')
      ? '100dvh'
      : '100vh';

  return (
    <div className="flex min-h-screen flex-col bg-[#0A0A0A] text-[#F5F5F5] lg:flex-row">
      {/* Mobile Top Bar */}
      <div
        ref={adminMobileHeaderRef}
        className="fixed inset-x-0 top-0 z-50 flex h-16 items-center justify-between border-b border-[#222222] bg-[#0A0A0A]/95 px-5 lg:hidden"
      >
        <div className="flex items-center gap-3">
          <span className="font-display text-sm font-semibold tracking-[0.24em] text-[#F5F5F5]">
            CHENAB
          </span>
          <span className="font-mono text-[11px] text-[#888888]">ADMIN</span>
        </div>

        <button
          ref={adminToggleButtonRef}
          type="button"
          onClick={() => {
            updateAdminMenuTop();
            setMobileNavOpen((prev) => !prev);
          }}
          aria-expanded={mobileNavOpen}
          aria-controls="admin-mobile-sidebar"
          aria-label={mobileNavOpen ? 'Close admin navigation' : 'Open admin navigation'}
          className="inline-flex h-10 w-10 items-center justify-center border border-[#262626] text-[#F5F5F5]"
        >
          {mobileNavOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </div>

      {/* Mobile Top Bar Spacer */}
      <div aria-hidden="true" className="h-16 shrink-0 lg:hidden" />

      {/* Mobile Backdrop */}
      {mobileNavOpen ? (
        <div
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
          className="fixed inset-x-0 bottom-0 z-40 bg-black/70 backdrop-blur-[2px] lg:hidden touch-none overscroll-none"
          style={{ top: `${adminMenuTop}px` }}
        />
      ) : null}

      {/* Sidebar Navigation */}
      <aside
        ref={adminSidebarRef}
        id="admin-mobile-sidebar"
        aria-label="Admin portal sidebar"
        style={
          mobileNavOpen
            ? {
                top: `${adminMenuTop}px`,
                maxHeight: `calc(${adminViewportUnit} - ${adminMenuTop}px)`,
              }
            : undefined
        }
        className={`${
          mobileNavOpen
            ? 'fixed inset-x-0 z-50 block overflow-y-auto overscroll-contain'
            : 'hidden'
        } lg:static lg:inset-auto lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:justify-between lg:max-h-none lg:overflow-visible border-b lg:border-b-0 lg:border-r border-[#222222] bg-[#0B0B0B]`}
      >
        <div>
          <div className="hidden lg:block border-b border-[#222222] px-6 py-6">
            {isExternalPublicLink ? (
              <a
                href={publicSiteHref}
                className="font-display text-base font-semibold tracking-[0.26em] text-[#F5F5F5]"
              >
                CHENAB
              </a>
            ) : (
              <Link
                href="/"
                className="font-display text-base font-semibold tracking-[0.26em] text-[#F5F5F5]"
              >
                CHENAB
              </Link>
            )}
            <p className="mt-1.5 font-mono text-[11px] text-[#888888]">admin.chenabmedia.in</p>
          </div>

          <nav className="p-4 space-y-6">
            {ADMIN_NAV_GROUPS.map((group) => (
              <div key={group.groupLabel} className="space-y-1">
                <p className="px-3 pb-1 font-mono text-[10px] tracking-[0.16em] text-[#777777] uppercase">
                  {group.groupLabel}
                </p>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id && (!item.subTab || securitySubTab === item.subTab);
                  return (
                    <button
                      key={`${item.id}-${item.subTab ?? 'main'}`}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        if (item.subTab) {
                          setSecuritySubTab(item.subTab);
                        }
                        setMobileNavOpen(false);
                      }}
                      aria-current={active ? 'page' : undefined}
                      className={`flex w-full min-h-[40px] items-center gap-3 px-3.5 py-2 text-left text-xs font-medium tracking-[0.1em] uppercase transition-colors ${
                        active
                          ? 'bg-[#F5F5F5] text-[#0A0A0A]'
                          : 'text-[#AAAAAA] hover:bg-[#141414] hover:text-[#F5F5F5]'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        <div className="border-t border-[#222222] p-4 space-y-2">
          <div className="px-3 py-1">
            <p className="font-mono text-[10px] text-[#CCCCCC] truncate">{actor.email}</p>
            <p className="font-mono text-[10px] text-[#777777] uppercase">Role: {actor.role}</p>
          </div>
          {isExternalPublicLink ? (
            <a
              href={publicSiteHref}
              onClick={() => setMobileNavOpen(false)}
              className="flex min-h-[40px] items-center justify-between px-3 text-xs text-[#CCCCCC] hover:bg-[#141414] hover:text-[#F5F5F5]"
            >
              <span>View Public Website</span>
              <ExternalLink className="h-3.5 w-3.5 text-[#777777]" aria-hidden="true" />
            </a>
          ) : (
            <Link
              href="/"
              onClick={() => setMobileNavOpen(false)}
              className="flex min-h-[40px] items-center justify-between px-3 text-xs text-[#CCCCCC] hover:bg-[#141414] hover:text-[#F5F5F5]"
            >
              <span>View Public Website</span>
              <ExternalLink className="h-3.5 w-3.5 text-[#777777]" aria-hidden="true" />
            </Link>
          )}
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="flex w-full min-h-[40px] items-center gap-2.5 px-3 text-left text-xs text-[#999999] hover:bg-[#141414] hover:text-[#F5F5F5]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <main className="flex-1 min-w-0 px-6 py-8 sm:px-10 lg:py-10">
        <div className="mx-auto max-w-6xl space-y-8">
          {/* Top Publishing & Firestore Status Bar */}
          <div className="flex flex-col gap-4 border border-[#242424] bg-[#0D0D0D] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-mono text-[10px] tracking-[0.16em] text-[#888888] uppercase">
                Firestore Project: {backendStatus?.projectId ?? FIREBASE_PROJECT_ID}
                {workspaceVia ? ` · Sync: ${workspaceVia}` : ''}
              </p>
              <p className="mt-1 text-xs text-[#CCCCCC]">
                {firestoreIsEmpty
                  ? 'Firestore is ready for initial non-destructive migration from your existing CMS records.'
                  : hasUnpublishedChanges
                    ? 'Draft contains unpublished edits. Public site continues showing the last published version.'
                    : publishedCms?.publishedAt
                      ? `Live site synced with Firestore (last published ${new Date(
                          publishedCms.publishedAt
                        ).toLocaleString('en-IN')}).`
                      : 'Connected to Cloud Firestore.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {firestoreIsEmpty && canPublish ? (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('security');
                    setSecuritySubTab('system');
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#F5F5F5] px-4 py-2 text-[11px] font-semibold tracking-[0.12em] text-[#F5F5F5] uppercase hover:bg-[#F5F5F5] hover:text-[#0A0A0A]"
                >
                  <Database className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Review Migration</span>
                </button>
              ) : null}

              <button
                type="button"
                disabled={loadingWorkspace}
                onClick={() => void loadWorkspace()}
                className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#2E2E2E] px-3.5 py-2 text-[11px] font-medium tracking-[0.12em] text-[#CCCCCC] uppercase hover:border-[#F5F5F5] hover:text-[#F5F5F5] disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Refresh</span>
              </button>

              <button
                type="button"
                disabled={!canPublish || publishing}
                title={
                  canPublish
                    ? 'Publish draft changes to public Firestore snapshot'
                    : 'Admin or Super Admin role required to publish live'
                }
                onClick={() => void handlePublishLive()}
                className="inline-flex min-h-[38px] items-center gap-1.5 bg-[#F5F5F5] px-4 py-2 text-[11px] font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{publishing ? 'Publishing...' : 'Publish Live'}</span>
              </button>
            </div>
          </div>

          {publishNotice ? (
            <p
              role="status"
              className="flex items-center gap-2 border border-[#2E2E2E] bg-[#111111] px-4 py-3 text-xs text-[#F5F5F5]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{publishNotice}</span>
            </p>
          ) : null}

          {workspaceError ? (
            <p
              role="alert"
              className="border border-[#3A3A3A] bg-[#141414] px-4 py-3 text-xs text-[#F5F5F5]"
            >
              {workspaceError}
            </p>
          ) : null}

          {loadingWorkspace && !workspaceVia ? (
            <p className="font-mono text-xs text-[#888888]">Loading Firestore workspace...</p>
          ) : activeTab === 'dashboard' ? (
            <AdminDashboardSection
              actor={actor}
              draftCms={draftCms}
              publishedCms={publishedCms}
              mediaItems={mediaItems}
              demoSubmissions={demoSubmissions}
              ticketOrders={ticketOrders}
              paymentTransactions={paymentTransactions}
              admins={admins}
              auditLogs={auditLogs}
              hasUnpublishedChanges={hasUnpublishedChanges}
              onNavigate={(tab) => {
                setActiveTab(tab);
                if (tab === 'security') {
                  setSecuritySubTab(canPublish ? 'audit' : 'admins');
                }
              }}
            />
          ) : activeTab === 'cms' ? (
            <CmsEditorsSection
              getToken={getIdToken}
              actor={actor}
              cms={draftCms}
              mediaItems={mediaItems}
              onDraftSaved={handleDraftSaved}
              onLibraryChanged={handleLibraryChanged}
            />
          ) : activeTab === 'releases' ? (
            <ReleasesManagerSection
              getToken={getIdToken}
              actor={actor}
              cms={draftCms}
              mediaItems={mediaItems}
              onDraftSaved={handleDraftSaved}
              onEntitySaved={handleEntitySaved}
              onLibraryChanged={handleLibraryChanged}
            />
          ) : activeTab === 'artists' ? (
            <ArtistsManagerSection
              getToken={getIdToken}
              actor={actor}
              cms={draftCms}
              mediaItems={mediaItems}
              onDraftSaved={handleDraftSaved}
              onEntitySaved={handleEntitySaved}
              onLibraryChanged={handleLibraryChanged}
            />
          ) : activeTab === 'events' ? (
            <EventsManagerSection
              getToken={getIdToken}
              actor={actor}
              cms={draftCms}
              mediaItems={mediaItems}
              onDraftSaved={handleDraftSaved}
              onEntitySaved={handleEntitySaved}
              onLibraryChanged={handleLibraryChanged}
            />
          ) : activeTab === 'demos' ? (
            <AdminGovernanceSection
              tab="demos"
              getToken={getIdToken}
              actor={actor}
              demoSubmissions={demoSubmissions}
              admins={admins}
              auditLogs={auditLogs}
              onRefreshWorkspace={loadWorkspace}
            />
          ) : activeTab === 'media' ? (
            <MediaLibrarySection
              getToken={getIdToken}
              actor={actor}
              items={mediaItems}
              cms={draftCms}
              imagekitConfigured={Boolean(backendStatus?.imagekitConfigured)}
              onItemsChange={handleLibraryChanged}
            />
          ) : activeTab === 'tickets' ? (
            <TicketManagementSection
              getToken={getIdToken}
              actor={actor}
              ticketOrders={ticketOrders}
              onRefreshWorkspace={loadWorkspace}
            />
          ) : activeTab === 'payments' ? (
            <PaymentManagementSection
              getToken={getIdToken}
              actor={actor}
              paymentTransactions={paymentTransactions}
              onRefreshWorkspace={loadWorkspace}
            />
          ) : (
            <div className="space-y-8">
              {/* Sub-tabs inside Admin & Security */}
              <div
                role="tablist"
                aria-label="Admin and Security sections"
                className="flex flex-wrap gap-1.5 border-b border-[#222222] pb-4"
              >
                {(canPublish
                  ? ([
                      { id: 'admins', label: 'Admins & Roles' },
                      { id: 'audit', label: `Audit Logs (${auditLogs.length})` },
                      { id: 'system', label: 'Firebase, ImageKit & Migration' },
                    ] as const)
                  : ([
                      { id: 'admins', label: 'Admins & Roles' },
                      { id: 'system', label: 'Firebase, ImageKit & Migration' },
                    ] as const)
                ).map((item) => {
                  const active = securitySubTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSecuritySubTab(item.id)}
                      className={`min-h-[38px] px-4 py-2 font-mono text-[11px] tracking-[0.12em] uppercase transition-colors ${
                        active
                          ? 'bg-[#F5F5F5] text-[#0A0A0A] font-semibold'
                          : 'border border-[#242424] bg-[#0D0D0D] text-[#999999] hover:text-[#F5F5F5]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {securitySubTab === 'admins' || (securitySubTab === 'audit' && canPublish) ? (
                <AdminGovernanceSection
                  tab={securitySubTab}
                  getToken={getIdToken}
                  actor={actor}
                  demoSubmissions={demoSubmissions}
                  admins={admins}
                  auditLogs={auditLogs}
                  onRefreshWorkspace={loadWorkspace}
                />
              ) : securitySubTab === 'audit' ? (
                <div className="border border-[#242424] bg-[#0D0D0D] p-6 text-xs text-[#999999]">
                  Audit logs are restricted to Admin and Super Admin accounts.
                </div>
              ) : (
                <div className="space-y-8">
                  <div className="border-b border-[#222222] pb-6">
                    <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
                      Infrastructure &amp; Migration
                    </p>
                    <h1 className="mt-2 font-display text-3xl font-medium text-[#F5F5F5]">
                      Firebase &amp; ImageKit Configuration
                    </h1>
                    <p className="mt-2 text-sm text-[#999999]">
                      Connected to existing Firebase project{' '}
                      <span className="font-mono text-[#F5F5F5]">
                        {backendStatus?.projectId ?? FIREBASE_PROJECT_ID}
                      </span>
                      . Private ImageKit credentials and Firebase Admin SDK access stay strictly
                      server-side.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-3">
                      <div className="flex items-center gap-2.5 text-[#F5F5F5]">
                        <Database className="h-4 w-4" aria-hidden="true" />
                        <h2 className="font-display text-lg font-medium">
                          Cloud Firestore &amp; Admin SDK
                        </h2>
                      </div>
                      <dl className="space-y-2 text-xs">
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#888888]">Firebase Project</dt>
                          <dd className="font-mono text-[#F5F5F5]">
                            {backendStatus?.projectId ?? FIREBASE_PROJECT_ID}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#888888]">Database ID</dt>
                          <dd className="font-mono text-[#CCCCCC] truncate">
                            {backendStatus?.firestoreDatabaseId ?? '—'}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#888888]">Runtime Mode</dt>
                          <dd className="font-mono text-[#F5F5F5] uppercase">
                            {backendStatus?.runtimeMode ?? 'preview'}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#888888]">Backend Admin SDK</dt>
                          <dd className="font-mono text-[#F5F5F5]">
                            {backendStatus?.adminSdkFirestoreReady
                              ? 'Connected (Runtime Service Account ADC)'
                              : backendStatus?.runtimeMode === 'production'
                                ? 'Service Account IAM Required (Writes Blocked)'
                                : 'Preview Sandbox Isolated (Client Rules Fallback)'}
                          </dd>
                        </div>
                      </dl>
                      {!backendStatus?.adminSdkFirestoreReady ? (
                        <div className="border border-[#262626] bg-[#0A0A0A] p-3.5 text-[11px] leading-relaxed text-[#999999]">
                          <p className="font-medium text-[#CCCCCC]">
                            {backendStatus?.runtimeMode === 'production'
                              ? 'Production Runtime Service Account Required'
                              : 'AI Studio Preview IAM Boundary'}
                          </p>
                          <p className="mt-1">
                            {backendStatus?.runtimeMode === 'production'
                              ? `In production, client-side fallback is disabled. Grant least-privilege Cloud Datastore User (roles/datastore.user) to your dedicated runtime service account on project ${backendStatus?.projectId ?? FIREBASE_PROJECT_ID}.`
                              : `AI Studio preview runs under a shared sandbox service account that intentionally has no default access to ${backendStatus?.projectId ?? FIREBASE_PROJECT_ID}. In production, your dedicated runtime service account handles all trusted Admin SDK writes exclusively server-side.`}
                          </p>
                        </div>
                      ) : null}
                    </div>

                    <div className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-3">
                      <div className="flex items-center gap-2.5 text-[#F5F5F5]">
                        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                        <h2 className="font-display text-lg font-medium">ImageKit CDN Provider</h2>
                      </div>
                      <p className="text-sm text-[#CCCCCC]">
                        Status:{' '}
                        <span className="font-mono text-[#F5F5F5]">
                          {backendStatus?.imagekitConfigured
                            ? `Connected (${backendStatus.imagekitEndpointHost})`
                            : 'Awaiting Server Environment Secrets'}
                        </span>
                      </p>
                      <p className="text-xs leading-relaxed text-[#888888]">
                        Set <span className="font-mono text-[#CCCCCC]">IMAGEKIT_PUBLIC_KEY</span>,{' '}
                        <span className="font-mono text-[#CCCCCC]">IMAGEKIT_PRIVATE_KEY</span>, and{' '}
                        <span className="font-mono text-[#CCCCCC]">IMAGEKIT_URL_ENDPOINT</span> in
                        your trusted backend environment (never{' '}
                        <span className="font-mono">VITE_</span> prefixed) to route uploads to
                        ImageKit CDN with WebP/AVIF delivery.
                      </p>
                    </div>
                  </div>

                  {/* Safe 2-Step Non-Destructive Migration Panel */}
                  <div className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h2 className="font-display text-lg font-medium text-[#F5F5F5]">
                          Non-Destructive Record Migration (Dry-Run Required)
                        </h2>
                        <p className="mt-1 text-xs leading-relaxed text-[#999999]">
                          Imports ONLY authentic, explicitly supplied CHENAB records using
                          create-if-absent rules. Sample artists, sample releases, sample events, and
                          seed media from{' '}
                          <span className="font-mono text-[#CCCCCC]">sampleCatalog.ts</span> are
                          strictly excluded and{' '}
                          <span className="font-mono text-[#CCCCCC]">sitePages/published</span> is
                          never auto-published during migration.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!canPublish || dryRunLoading}
                        onClick={() => void handleRunMigrationDryRun()}
                        className="inline-flex min-h-[42px] shrink-0 items-center gap-2 border border-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#F5F5F5] uppercase hover:bg-[#F5F5F5] hover:text-[#0A0A0A] disabled:opacity-40"
                      >
                        <Database className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {dryRunLoading ? 'Inspecting...' : '1. Run Read-Only Dry-Run'}
                        </span>
                      </button>
                    </div>

                    {dryRunReport ? (
                      <div className="border border-[#262626] bg-[#0A0A0A] p-4 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E1E1E] pb-3 font-mono text-[11px]">
                          <span className="text-[#F5F5F5]">
                            Dry-Run Report ({dryRunReport.via}) — Zero Writes Performed
                          </span>
                          <span className="text-[#888888]">
                            {dryRunReport.projectId} / {dryRunReport.firestoreDatabaseId}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 font-mono text-[11px]">
                          <div className="space-y-1.5">
                            <p className="text-[#F5F5F5] uppercase tracking-[0.1em]">
                              Would Create ({dryRunReport.totalWouldCreate})
                            </p>
                            <p className="text-[#CCCCCC]">
                              sitePages (draft only):{' '}
                              {dryRunReport.wouldCreate.sitePages.join(', ') || 'none'}
                            </p>
                            <p className="text-[#CCCCCC]">
                              artists: {dryRunReport.wouldCreate.artists.join(', ') || 'none'}
                            </p>
                            <p className="text-[#CCCCCC]">
                              releases: {dryRunReport.wouldCreate.releases.join(', ') || 'none'}
                            </p>
                            <p className="text-[#CCCCCC]">
                              events: {dryRunReport.wouldCreate.events.join(', ') || 'none'}
                            </p>
                            <p className="text-[#CCCCCC]">
                              mediaLibrary:{' '}
                              {dryRunReport.wouldCreate.mediaLibrary.join(', ') || 'none'}
                            </p>
                            <p className="text-[#CCCCCC]">
                              admins: {dryRunReport.wouldCreate.admins.join(', ') || 'none'}
                            </p>
                          </div>

                          <div className="space-y-1.5">
                            <p className="text-[#999999] uppercase tracking-[0.1em]">
                              Would Skip (Already Exist) &amp; Excluded Samples
                            </p>
                            <p className="text-[#888888]">
                              Existing skipped — sitePages:{' '}
                              {dryRunReport.wouldSkipExisting.sitePages.length}, artists:{' '}
                              {dryRunReport.wouldSkipExisting.artists.length}, releases:{' '}
                              {dryRunReport.wouldSkipExisting.releases.length}, events:{' '}
                              {dryRunReport.wouldSkipExisting.events.length}, mediaLibrary:{' '}
                              {dryRunReport.wouldSkipExisting.mediaLibrary.length}, admins:{' '}
                              {dryRunReport.wouldSkipExisting.admins.length}
                            </p>
                            <p className="text-[#888888]">
                              Local files found — cms-state.json:{' '}
                              {dryRunReport.sourceFound.localCmsFile ? 'yes' : 'no'},
                              media-library.json:{' '}
                              {dryRunReport.sourceFound.localMediaFile ? 'yes' : 'no'}
                            </p>
                            <p className="text-[#888888]">
                              Sample records excluded — artists:{' '}
                              {dryRunReport.excludedSampleIds.artists.length}, releases:{' '}
                              {dryRunReport.excludedSampleIds.releases.length}, events:{' '}
                              {dryRunReport.excludedSampleIds.events.length}, media:{' '}
                              {dryRunReport.excludedSampleIds.mediaLibrary.length} (sampleCatalog.ts
                              permanently excluded)
                            </p>
                          </div>
                        </div>

                        {dryRunReport.totalWouldCreate > 0 ? (
                          <div className="border-t border-[#1E1E1E] pt-4 space-y-3">
                            <label className="flex items-start gap-2.5 text-xs text-[#CCCCCC] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={migrationConfirmed}
                                onChange={(e) => setMigrationConfirmed(e.target.checked)}
                                className="mt-0.5 h-4 w-4 accent-[#F5F5F5]"
                              />
                              <span>
                                I have reviewed the dry-run report above and explicitly confirm
                                importing these {dryRunReport.totalWouldCreate} record
                                {dryRunReport.totalWouldCreate === 1 ? '' : 's'} into{' '}
                                <span className="font-mono text-[#F5F5F5]">
                                  {dryRunReport.projectId}
                                </span>{' '}
                                without overwriting existing Firestore documents.
                              </span>
                            </label>

                            <button
                              type="button"
                              disabled={!canPublish || !migrationConfirmed || migrating}
                              onClick={() => void handleRunMigration()}
                              className="inline-flex min-h-[42px] items-center gap-2 bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Database className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {migrating
                                  ? 'Executing Confirmed Migration...'
                                  : '2. Execute Confirmed Migration'}
                              </span>
                            </button>
                          </div>
                        ) : (
                          <p className="border-t border-[#1E1E1E] pt-3 text-xs text-[#999999]">
                            No new authentic records need to be migrated. Add genuine CHENAB
                            content via the Media Library and CMS editors when ready.
                          </p>
                        )}
                      </div>
                    ) : null}

                    {migrationSummary ? (
                      <div className="border border-[#262626] bg-[#0A0A0A] p-4 font-mono text-xs text-[#CCCCCC] space-y-1.5">
                        <p className="text-[#F5F5F5]">
                          Confirmed migration completed via {migrationSummary.via} (zero overwrites):
                        </p>
                        <p>
                          Created — sitePages: {migrationSummary.created.sitePages}, artists:{' '}
                          {migrationSummary.created.artists}, releases:{' '}
                          {migrationSummary.created.releases}, events:{' '}
                          {migrationSummary.created.events}, mediaLibrary:{' '}
                          {migrationSummary.created.mediaLibrary}, admins:{' '}
                          {migrationSummary.created.admins}
                        </p>
                        <p className="text-[#888888]">
                          Skipped (already existed) — sitePages: {migrationSummary.skipped.sitePages},
                          artists: {migrationSummary.skipped.artists}, releases:{' '}
                          {migrationSummary.skipped.releases}, events:{' '}
                          {migrationSummary.skipped.events}, mediaLibrary:{' '}
                          {migrationSummary.skipped.mediaLibrary}, admins:{' '}
                          {migrationSummary.skipped.admins}
                        </p>
                        <p className="text-[#888888]">
                          Sample records excluded — artists:{' '}
                          {migrationSummary.excludedSamples.artists}, releases:{' '}
                          {migrationSummary.excludedSamples.releases}, events:{' '}
                          {migrationSummary.excludedSamples.events}, media:{' '}
                          {migrationSummary.excludedSamples.mediaLibrary}
                        </p>
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

async function getTokenOrThrow(getIdToken: (force?: boolean) => Promise<string | null>) {
  const token = await getIdToken();
  if (!token) throw new Error('Administrator session expired. Please sign in again.');
  return token;
}
