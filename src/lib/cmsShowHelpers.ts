import type { CmsEvent, CmsState, CmsTicketedEvent } from '../types/media';

export interface ShowDependentRecordsSummary {
  hasDependencies: boolean;
  ticketOrders: number;
  paymentTransactions: number;
  issuedTickets: number;
  refunds: number;
  checkIns: number;
  checkedAt: string;
}

export interface EventsAndShowsSummary {
  eventCount: number;
  publishedEventCount: number;
  hasShow: boolean;
  isShowLive: boolean;
  isShowArchived: boolean;
  isShowLinked: boolean;
  totalCount: number;
  liveCount: number;
  ticketTierCount: number;
}

/**
 * Returns true if the featured ticketed show has any user-configured content
 * (title, subtitle, poster, venue, or ticket categories) that can be viewed, archived, or cleared.
 */
export function hasTicketedShowContent(show?: CmsTicketedEvent | null): boolean {
  if (!show) return false;
  return Boolean(
    show.title?.trim() ||
      show.subtitle?.trim() ||
      show.posterImage?.trim() ||
      show.venueName?.trim() ||
      (show.categories?.length ?? 0) > 0
  );
}

/**
 * Returns true when the featured ticketed show is explicitly archived.
 */
export function isTicketedShowArchived(show?: CmsTicketedEvent | null): boolean {
  return show?.showStatus === 'Archive';
}

/**
 * Returns true when the featured ticketed show has a non-sample title and is NOT archived.
 */
export function hasActiveTicketedShow(show?: CmsTicketedEvent | null): boolean {
  if (!show || show.isSamplePlaceholder === true) return false;
  if (isTicketedShowArchived(show)) return false;
  return Boolean(show.title?.trim());
}

/**
 * Resolves the canonical CMS state for the Admin Portal by preventing a missing
 * `sitePages/draft` document or empty `draft.ticketedEvent` from hiding real
 * `events`, `releases`, `artists`, or an existing `sitePages/published.ticketedEvent`.
 */
export function resolveAdminCmsState(
  draftCms: CmsState | null,
  publishedCms: CmsState | null,
  fallbackEmpty: CmsState
): CmsState {
  if (!draftCms && !publishedCms) {
    return fallbackEmpty;
  }
  if (!draftCms && publishedCms) {
    return publishedCms;
  }
  if (draftCms && !publishedCms) {
    return draftCms;
  }

  const draft = draftCms!;
  const published = publishedCms!;
  const draftHasShow = hasTicketedShowContent(draft.ticketedEvent);
  const publishedHasShow = hasTicketedShowContent(published.ticketedEvent);

  return {
    ...draft,
    homepageHero: draft.homepageHero?.imageUrl ? draft.homepageHero : published.homepageHero ?? draft.homepageHero,
    aboutVisual: draft.aboutVisual?.imageUrl ? draft.aboutVisual : published.aboutVisual ?? draft.aboutVisual,
    releases: draft.releases.length > 0 ? draft.releases : published.releases,
    artists: draft.artists.length > 0 ? draft.artists : published.artists,
    events: draft.events.length > 0 ? draft.events : published.events,
    ticketedEvent:
      draftHasShow || !publishedHasShow ? draft.ticketedEvent : published.ticketedEvent,
  };
}

/**
 * Projects a standalone published, non-archived ticketed show (not linked to an `events`
 * document) into a display-only `CmsEvent` so public Events and Home sections reflect it accurately.
 */
export function getStandaloneLiveShowEvent(
  cms: Pick<CmsState, 'events' | 'ticketedEvent'>
): CmsEvent | null {
  const show = cms.ticketedEvent;
  if (!hasActiveTicketedShow(show)) return null;

  const associatedId = show.associatedEventId?.trim();
  if (associatedId && cms.events.some((ev) => ev.id === associatedId)) {
    return null;
  }

  const venueParts = [show.venueName?.trim(), show.venueAddress?.trim()].filter(Boolean);
  const venue = venueParts[0] || 'TBA';
  const city = venueParts[1] || '';

  return {
    id: show.id?.trim() || 'featured-live-show',
    slug: show.id?.trim() || 'featured-live-show',
    title: show.title.trim(),
    date: show.date?.trim() || 'TBA',
    time: show.doorsOpen?.trim() || 'TBA',
    venue,
    city,
    status: show.showStatus ?? ((show.categories?.length ?? 0) > 0 ? 'Tickets Live' : 'Announced'),
    ...(show.posterImage?.trim() ? { posterImage: show.posterImage.trim() } : {}),
    ...(show.posterMediaId?.trim() ? { posterMediaId: show.posterMediaId.trim() } : {}),
    description: show.description?.trim() || show.subtitle?.trim() || '',
    ticketPath: '/ticket',
    lineupNote: show.subtitle?.trim() || '',
    publishStatus: 'published',
  };
}

/**
 * Returns all `events` collection items plus the standalone live ticketed show if it
 * isn't already represented by a linked event document.
 */
export function getCombinedDisplayEvents(
  cms: Pick<CmsState, 'events' | 'ticketedEvent'>
): CmsEvent[] {
  const publicEvents = cms.events.filter(
    (ev) => ev.publishStatus !== 'archived' && ev.status !== 'Archive'
  );
  const standalone = getStandaloneLiveShowEvent({
    events: publicEvents,
    ticketedEvent: cms.ticketedEvent,
  });
  if (!standalone) return publicEvents;
  return [...publicEvents, standalone];
}

/**
 * Computes consistent Admin counts across `events` documents and `sitePages.ticketedEvent`,
 * including archived shows so admins retain visibility over historical records.
 */
export function getEventsAndShowsSummary(
  cms: Pick<CmsState, 'events' | 'ticketedEvent'>
): EventsAndShowsSummary {
  const eventCount = cms.events.length;
  const publishedEventCount = cms.events.filter((ev) => ev.publishStatus === 'published').length;
  const show = cms.ticketedEvent;
  const hasShow = Boolean(show && show.isSamplePlaceholder !== true && show.title?.trim());
  const isShowArchived = hasShow && isTicketedShowArchived(show);
  const isShowLive = hasShow && !isShowArchived;
  const associatedId = show?.associatedEventId?.trim();
  const isShowLinked = Boolean(
    hasShow && associatedId && cms.events.some((ev) => ev.id === associatedId)
  );
  const totalCount = eventCount + (hasShow && !isShowLinked ? 1 : 0);
  const liveCount = publishedEventCount + (isShowLive && !isShowLinked ? 1 : 0);
  const ticketTierCount = show?.categories?.length ?? 0;

  return {
    eventCount,
    publishedEventCount,
    hasShow,
    isShowLive,
    isShowArchived,
    isShowLinked,
    totalCount,
    liveCount,
    ticketTierCount,
  };
}

export function formatDependentRecordsMessage(summary: ShowDependentRecordsSummary): string {
  const parts: string[] = [];
  if (summary.ticketOrders > 0) {
    parts.push(`${summary.ticketOrders} ticket ${summary.ticketOrders === 1 ? 'order' : 'orders'}`);
  }
  if (summary.paymentTransactions > 0) {
    parts.push(
      `${summary.paymentTransactions} payment ${summary.paymentTransactions === 1 ? 'transaction' : 'transactions'}`
    );
  }
  if (summary.issuedTickets > 0) {
    parts.push(`${summary.issuedTickets} issued ${summary.issuedTickets === 1 ? 'ticket' : 'tickets'}`);
  }
  if (summary.refunds > 0) {
    parts.push(`${summary.refunds} ${summary.refunds === 1 ? 'refund' : 'refunds'}`);
  }
  if (summary.checkIns > 0) {
    parts.push(`${summary.checkIns} ${summary.checkIns === 1 ? 'check-in' : 'check-ins'}`);
  }
  if (parts.length === 0) {
    return 'No dependent ticket or payment records exist for this show.';
  }
  return `Cannot permanently delete because ${parts.join(', ')} exist. Archive this show instead to remove it from public listings while preserving historical records.`;
}
