import {
  ArrowRight,
  Calendar,
  CreditCard,
  Disc3,
  Images,
  Inbox,
  LayoutGrid,
  Ticket,
  Users,
} from 'lucide-react';
import { getEventsAndShowsSummary } from '../../lib/cmsShowHelpers';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import type {
  AdminAccount,
  AuditLogEntry,
  CmsState,
  DemoSubmissionEntry,
  MediaItem,
  PaymentTransactionRecord,
  TicketOrderRecord,
} from '../../types/media';

export type AdminModuleTab =
  | 'dashboard'
  | 'cms'
  | 'releases'
  | 'artists'
  | 'events'
  | 'demos'
  | 'media'
  | 'tickets'
  | 'payments'
  | 'security';

interface AdminDashboardSectionProps {
  actor: ClientAdminActor;
  draftCms: CmsState;
  publishedCms: CmsState | null;
  mediaItems: MediaItem[];
  demoSubmissions: DemoSubmissionEntry[];
  ticketOrders: TicketOrderRecord[];
  paymentTransactions: PaymentTransactionRecord[];
  admins: AdminAccount[];
  auditLogs: AuditLogEntry[];
  hasUnpublishedChanges: boolean;
  onNavigate: (tab: AdminModuleTab) => void;
}

export function AdminDashboardSection({
  actor,
  draftCms,
  publishedCms,
  mediaItems,
  demoSubmissions,
  ticketOrders,
  paymentTransactions,
  admins,
  auditLogs,
  hasUnpublishedChanges,
  onNavigate,
}: AdminDashboardSectionProps) {
  const publishedReleaseCount = draftCms.releases.filter(
    (r) => r.publishStatus === 'published'
  ).length;
  const publishedArtistCount = draftCms.artists.filter(
    (a) => a.publishStatus === 'published'
  ).length;
  const eventsSummary = getEventsAndShowsSummary(draftCms);
  const newDemoCount = demoSubmissions.filter((d) => d.reviewStatus === 'new').length;
  const pendingTicketsCount = ticketOrders.filter(
    (o) => o.status === 'pending' || o.status === 'confirmed'
  ).length;
  const unreconciledPaymentsCount = paymentTransactions.filter(
    (p) => p.reconciliationStatus === 'unreconciled' || p.reconciliationStatus === 'mismatch'
  ).length;

  const cards: Array<{
    label: string;
    value: string;
    detail: string;
    tab: AdminModuleTab;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      label: 'Releases',
      value: String(draftCms.releases.length),
      detail: `${publishedReleaseCount} published · ${draftCms.releases.length - publishedReleaseCount} draft/archived`,
      tab: 'releases',
      icon: Disc3,
    },
    {
      label: 'Artists',
      value: String(draftCms.artists.length),
      detail: `${publishedArtistCount} published · ${draftCms.artists.length - publishedArtistCount} draft/archived`,
      tab: 'artists',
      icon: Users,
    },
    {
      label: 'Events & Shows',
      value: String(eventsSummary.totalCount),
      detail: eventsSummary.hasShow
        ? `${eventsSummary.publishedEventCount} live events · ${eventsSummary.isShowArchived ? '1 archived show' : '1 live show'} · ${eventsSummary.ticketTierCount} tiers`
        : `${eventsSummary.publishedEventCount} published events · ${eventsSummary.ticketTierCount} ticket tiers`,
      tab: 'events',
      icon: Calendar,
    },
    {
      label: 'Demo Submissions',
      value: String(demoSubmissions.length),
      detail: `${newDemoCount} new awaiting A&R review`,
      tab: 'demos',
      icon: Inbox,
    },
    {
      label: 'Media Library',
      value: String(mediaItems.length),
      detail: 'ImageKit & visual assets',
      tab: 'media',
      icon: Images,
    },
    {
      label: 'Ticket Orders',
      value: String(ticketOrders.length),
      detail: `${pendingTicketsCount} active / pending check-in`,
      tab: 'tickets',
      icon: Ticket,
    },
    {
      label: 'Payments',
      value: String(paymentTransactions.length),
      detail: `${unreconciledPaymentsCount} need reconciliation`,
      tab: 'payments',
      icon: CreditCard,
    },
    {
      label: 'Website & Security',
      value: admins.length > 0 ? String(admins.length) : actor.role.toUpperCase(),
      detail: admins.length > 0 ? 'Active & roster admins' : 'Role-scoped workspace',
      tab: 'security',
      icon: LayoutGrid,
    },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] tracking-[0.16em] text-[#777777] uppercase">
            {actor.role.replace('_', ' ')}
          </p>
          <h1 className="mt-1.5 font-display text-3xl font-medium tracking-tight text-[#F5F5F5]">
            Overview
          </h1>
          <p className="mt-1.5 text-sm text-[#888888]">
            Manage releases, artists, events, shows, media, submissions, and tickets.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('cms')}
          className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-lg border border-[#2C2C2C] px-4 py-2 text-xs font-medium tracking-[0.1em] text-[#F5F5F5] uppercase transition-colors hover:border-[#F5F5F5]"
        >
          <span>Website Content</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Live Sync Summary */}
      <div className="rounded-xl border border-[#222222] bg-[#0D0D0D] p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-mono text-[10px] tracking-[0.16em] text-[#777777] uppercase">
              Sync Status
            </p>
            <p className="mt-1 text-sm text-[#F5F5F5]">
              {!publishedCms
                ? 'Ready to publish your first item.'
                : hasUnpublishedChanges
                  ? 'Live catalogue synced. Existing drafts remain private.'
                  : 'Connected and synced with Cloud Firestore.'}
            </p>
          </div>
          <div className="font-mono text-[11px] text-[#888888]">
            {publishedCms?.publishedAt
              ? `Updated ${new Date(publishedCms.publishedAt).toLocaleString('en-IN')}`
              : 'Live'}
          </div>
        </div>
      </div>

      {/* 8 Overview Metric Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={() => onNavigate(card.tab)}
              className="group flex flex-col justify-between rounded-xl border border-[#202020] bg-[#0D0D0D] p-5 text-left transition-colors hover:border-[#444444]"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
                  {card.label}
                </span>
                <Icon className="h-4 w-4 text-[#666666] group-hover:text-[#F5F5F5]" aria-hidden="true" />
              </div>
              <p className="mt-4 font-display text-3xl font-medium tabular-nums text-[#F5F5F5]">
                {card.value}
              </p>
              <p className="mt-2 font-mono text-[11px] text-[#777777]">{card.detail}</p>
            </button>
          );
        })}
      </div>

      {actor.role === 'super_admin' || actor.role === 'admin' ? (
        <div className="rounded-xl border border-[#202020] bg-[#0D0D0D] overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#1E1E1E] px-5 py-4">
            <h2 className="font-display text-lg font-medium text-[#F5F5F5]">Recent Audit Activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('security')}
              className="font-mono text-[11px] tracking-[0.12em] text-[#AAAAAA] uppercase hover:text-[#F5F5F5]"
            >
              View All Logs →
            </button>
          </div>

          {auditLogs.length === 0 ? (
            <div className="p-8 text-xs text-[#888888]">No audit entries recorded yet.</div>
          ) : (
            <ul className="divide-y divide-[#1A1A1A]">
              {auditLogs.slice(0, 6).map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-col gap-1 px-5 py-3.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-[11px] text-[#F5F5F5]">{entry.action}</span>
                    <span className="mx-2 text-[#444444]">·</span>
                    <span className="text-[#CCCCCC]">{entry.summary}</span>
                  </div>
                  <div className="shrink-0 font-mono text-[10px] text-[#777777]">
                    {entry.actorEmail} ·{' '}
                    {entry.createdAt
                      ? new Date(entry.createdAt).toLocaleDateString('en-IN', {
                          month: 'short',
                          day: 'numeric',
                        })
                      : '—'}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
