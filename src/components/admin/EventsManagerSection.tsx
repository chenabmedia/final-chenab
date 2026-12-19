import { useEffect, useMemo, useState } from 'react';
import { Archive, Plus, Search, Trash2 } from 'lucide-react';
import {
  archiveTicketedShowRecord,
  deleteCmsEntityRecord,
  deleteTicketedShowRecord,
  fetchTicketedShowDependencies,
  saveCmsEntityRecord,
  saveTicketedShowRecord,
  ShowDependenciesError,
  type ActiveEventsCleanupResult,
} from '../../lib/adminApi';
import {
  getEntityPublishActionConfig,
  slugifyEntityLabel,
  upsertEntityInCmsState,
} from '../../lib/cmsPublishing';
import {
  formatDependentRecordsMessage,
  getEventsAndShowsSummary,
  hasTicketedShowContent,
  type ShowDependentRecordsSummary,
} from '../../lib/cmsShowHelpers';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import type { EventStatus, TicketCategory } from '../../types/domain';
import type { CmsEvent, CmsState, CmsTicketedEvent, MediaItem, PublishStatus } from '../../types/media';
import { ActiveEventsCleanupPanel } from './ActiveEventsCleanupPanel';
import { CmsImageField } from './CmsImageField';

interface EventsManagerSectionProps {
  getToken: () => Promise<string | null>;
  actor: ClientAdminActor;
  cms: CmsState;
  mediaItems: MediaItem[];
  onDraftSaved: (nextCms: CmsState) => void;
  onEntitySaved?: (
    nextCms: CmsState,
    meta: { entityLabel: string; publishStatus: PublishStatus; refreshPublic: boolean }
  ) => Promise<void> | void;
  onShowSaved?: (
    nextCms: CmsState,
    meta: { showTitle: string; publishStatus: 'draft' | 'published' }
  ) => Promise<void> | void;
  onShowArchived?: (nextCms: CmsState, archivedTitle: string) => Promise<void> | void;
  onShowDeleted?: (nextCms: CmsState, deletedTitle: string) => Promise<void> | void;
  onBulkCleanupApplied?: (result: ActiveEventsCleanupResult) => Promise<void> | void;
  onLibraryChanged: (nextItems: MediaItem[], refreshAll?: boolean) => void;
}

const EVENT_STATUSES: EventStatus[] = ['Announced', 'Tickets Pending', 'Tickets Live', 'Archive'];
const PUBLISH_STATUSES: PublishStatus[] = ['draft', 'published', 'archived'];

const STATUS_BADGE_CLASSES: Record<PublishStatus, string> = {
  published: 'border-[#3D3D3D] bg-[#F5F5F5] text-[#0A0A0A]',
  draft: 'border-[#2E2E2E] bg-[#161616] text-[#CCCCCC]',
  archived: 'border-[#262626] bg-[#0F0F0F] text-[#777777]',
};

function createEmptyEvent(): CmsEvent {
  return {
    id: `ev-${Date.now().toString(36)}`,
    slug: '',
    title: '',
    date: '',
    time: '19:00 IST',
    venue: '',
    city: 'Jammu',
    status: 'Announced',
    posterImage: '',
    posterMediaId: '',
    description: '',
    ticketPath: '/ticket',
    lineupNote: '',
    publishStatus: 'draft',
  };
}

function createEmptyTicketCategory(): TicketCategory {
  return {
    id: `tier-${Date.now().toString(36)}`,
    name: 'General Admission',
    description: 'Standard entry pass',
    priceInr: 499,
    availableQuantity: 100,
    maxPerOrder: 4,
  };
}

function cloneTicketedEvent(source: CmsTicketedEvent): CmsTicketedEvent {
  return {
    ...source,
    associatedEventId: source.associatedEventId ?? '',
    description: source.description ?? '',
    showStatus: source.showStatus ?? 'Announced',
    bookingNotes: [...(source.bookingNotes ?? [])],
    categories: (source.categories ?? []).map((c) => ({ ...c })),
    ...(source.convenienceFee ? { convenienceFee: { ...source.convenienceFee } } : {}),
  };
}

export function EventsManagerSection({
  getToken,
  actor,
  cms,
  mediaItems,
  onDraftSaved,
  onEntitySaved,
  onShowSaved,
  onShowArchived,
  onShowDeleted,
  onBulkCleanupApplied,
  onLibraryChanged,
}: EventsManagerSectionProps) {
  const canManageLifecycle = actor.role === 'super_admin' || actor.role === 'admin';
  const [subTab, setSubTab] = useState<'events' | 'shows'>('events');
  const [statusFilter, setStatusFilter] = useState<'all' | PublishStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(cms.events[0]?.id ?? null);
  const [eventForm, setEventForm] = useState<CmsEvent | null>(
    cms.events[0] ? { ...cms.events[0] } : null
  );
  const [isNew, setIsNew] = useState(false);
  const [ticketedForm, setTicketedForm] = useState<CmsTicketedEvent>(() =>
    cloneTicketedEvent(cms.ticketedEvent)
  );
  const [newBookingNote, setNewBookingNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [archivingShow, setArchivingShow] = useState(false);
  const [confirmArchiveShow, setConfirmArchiveShow] = useState(false);
  const [deletingShow, setDeletingShow] = useState(false);
  const [confirmDeleteShow, setConfirmDeleteShow] = useState(false);
  const [showDependencies, setShowDependencies] = useState<ShowDependentRecordsSummary | null>(null);
  const [loadingDependencies, setLoadingDependencies] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!eventForm && !isNew && cms.events.length > 0) {
      const first = cms.events[0];
      setSelectedId(first.id);
      setEventForm({ ...first });
    }
  }, [cms.events, eventForm, isNew]);

  useEffect(() => {
    setTicketedForm(cloneTicketedEvent(cms.ticketedEvent));
  }, [cms.ticketedEvent]);

  const filteredEvents = useMemo(() => {
    return cms.events.filter((ev) => {
      const st = ev.publishStatus ?? 'draft';
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          ev.title.toLowerCase().includes(q) ||
          ev.venue.toLowerCase().includes(q) ||
          ev.city.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [cms.events, statusFilter, search]);

  const actionConfig = getEntityPublishActionConfig({
    entityKind: 'event',
    selectedStatus: eventForm?.publishStatus,
    isNew,
    canManageLifecycle,
  });

  const eventsSummary = useMemo(() => getEventsAndShowsSummary(cms), [cms]);
  const hasExistingShow = eventsSummary.hasShow;
  const isShowArchived = eventsSummary.isShowArchived;
  const hasClearableShow = hasTicketedShowContent(cms.ticketedEvent);
  const currentShowId = cms.ticketedEvent?.id?.trim() || '';

  useEffect(() => {
    if (!canManageLifecycle || !hasClearableShow || !currentShowId) {
      setShowDependencies(null);
      setLoadingDependencies(false);
      return;
    }
    let active = true;
    setLoadingDependencies(true);
    void getToken()
      .then((token) => {
        if (!token) return null;
        return fetchTicketedShowDependencies(token, actor, currentShowId);
      })
      .then((deps) => {
        if (active && deps) setShowDependencies(deps);
      })
      .catch(() => {
        if (active) setShowDependencies(null);
      })
      .finally(() => {
        if (active) setLoadingDependencies(false);
      });
    return () => {
      active = false;
    };
  }, [actor, canManageLifecycle, currentShowId, getToken, hasClearableShow, subTab]);

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventForm) return;
    if (
      !eventForm.title.trim() ||
      !eventForm.date.trim() ||
      !eventForm.venue.trim() ||
      !eventForm.description.trim()
    ) {
      setError('Title, date, venue, and description are required.');
      return;
    }

    const cleanSlug = eventForm.slug.trim()
      ? slugifyEntityLabel(eventForm.slug)
      : slugifyEntityLabel(eventForm.title) || eventForm.id;

    const existingIndex = cms.events.findIndex((ev) => ev.id === eventForm.id);
    const previousEvent = existingIndex >= 0 ? cms.events[existingIndex] : undefined;
    const sortOrder =
      existingIndex >= 0
        ? (previousEvent?.sortOrder ?? existingIndex)
        : cms.events.length;

    const normalized: CmsEvent = {
      ...eventForm,
      slug: cleanSlug,
      title: eventForm.title.trim(),
      date: eventForm.date.trim(),
      time: eventForm.time.trim() || 'TBA',
      venue: eventForm.venue.trim(),
      city: eventForm.city.trim() || 'Jammu',
      description: eventForm.description.trim(),
      ticketPath: eventForm.ticketPath.trim() || '/ticket',
      lineupNote: eventForm.lineupNote.trim(),
      publishStatus: actionConfig.effectiveRequestedStatus,
      sortOrder,
      isSamplePlaceholder: false,
    };

    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const saved = await saveCmsEntityRecord(token, actor, {
        entityType: 'events',
        entity: normalized,
        sortOrder,
        mode: actionConfig.mode,
      });

      const returnedEntity = saved.entity as CmsEvent | undefined;
      const persistedEvent: CmsEvent = {
        ...normalized,
        ...(returnedEntity ?? {}),
        publishStatus: saved.publishStatus,
      };
      const nextCms = upsertEntityInCmsState(cms, 'events', persistedEvent, actor.email);
      const refreshPublic =
        actionConfig.mode === 'publish' ||
        previousEvent?.publishStatus === 'published' ||
        saved.publishStatus === 'published';

      if (onEntitySaved) {
        await onEntitySaved(nextCms, {
          entityLabel: `event "${persistedEvent.title}"`,
          publishStatus: saved.publishStatus,
          refreshPublic,
        });
      } else {
        onDraftSaved(nextCms);
      }

      setIsNew(false);
      setEventForm(persistedEvent);
      setNotice(
        saved.publishStatus === 'published'
          ? isNew
            ? `Published "${persistedEvent.title}" live.`
            : `Saved changes to "${persistedEvent.title}".`
          : saved.publishStatus === 'archived'
            ? `Saved changes to archived event "${persistedEvent.title}".`
            : `Saved changes to draft event "${persistedEvent.title}".`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save event.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEvent = async () => {
    if (!eventForm || !canManageLifecycle) return;
    setDeleting(true);
    setError(null);
    try {
      const existing = cms.events.find((ev) => ev.id === eventForm.id);
      if (existing) {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        await deleteCmsEntityRecord(token, actor, 'events', eventForm.id);
        const remaining = cms.events.filter((ev) => ev.id !== eventForm.id);
        const nextCms: CmsState = {
          ...cms,
          events: remaining,
          updatedBy: actor.email,
          updatedAt: new Date().toISOString(),
        };
        if (onEntitySaved) {
          await onEntitySaved(nextCms, {
            entityLabel: `event "${existing.title}"`,
            publishStatus: 'archived',
            refreshPublic: existing.publishStatus === 'published',
          });
        } else {
          onDraftSaved(nextCms);
        }
        setEventForm(remaining[0] ? { ...remaining[0] } : null);
        setSelectedId(remaining[0]?.id ?? null);
      } else {
        setEventForm(cms.events[0] ? { ...cms.events[0] } : null);
        setSelectedId(cms.events[0]?.id ?? null);
      }
      setConfirmDelete(false);
      setIsNew(false);
      setNotice('Event removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete event.');
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveTicketedShowcase = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: CmsTicketedEvent = {
      ...ticketedForm,
      id: ticketedForm.id.trim() || 'chenab-live-event',
      title: ticketedForm.title.trim(),
      subtitle: ticketedForm.subtitle.trim(),
      associatedEventId: ticketedForm.associatedEventId?.trim() || '',
      description: ticketedForm.description?.trim() || '',
      showStatus: ticketedForm.showStatus ?? 'Announced',
      date: ticketedForm.date.trim(),
      doorsOpen: ticketedForm.doorsOpen.trim(),
      venueName: ticketedForm.venueName.trim(),
      venueAddress: ticketedForm.venueAddress.trim(),
      ageRestriction: ticketedForm.ageRestriction.trim(),
      bookingNotes: ticketedForm.bookingNotes.map((n) => n.trim()).filter(Boolean),
      categories: ticketedForm.categories
        .filter((c) => c.name.trim().length > 0)
        .map((c) => ({
          ...c,
          name: c.name.trim(),
          description: c.description.trim(),
          priceInr: Math.max(0, Number(c.priceInr) || 0),
          availableQuantity: Math.max(0, Number(c.availableQuantity) || 0),
          maxPerOrder: Math.max(1, Number(c.maxPerOrder) || 1),
        })),
      isSamplePlaceholder: false,
    };

    const targetMode: 'draft' | 'publish' = canManageLifecycle ? 'publish' : 'draft';
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const saved = await saveTicketedShowRecord(token, actor, {
        ticketedEvent: cleaned,
        mode: targetMode,
      });

      const nextCms: CmsState = {
        ...cms,
        ticketedEvent: saved.ticketedEvent,
        updatedBy: actor.email,
        updatedAt: new Date().toISOString(),
      };

      if (onShowSaved) {
        await onShowSaved(nextCms, {
          showTitle: saved.ticketedEvent.title || 'Show',
          publishStatus: saved.publishStatus,
        });
      } else {
        onDraftSaved(nextCms);
      }

      setTicketedForm(cloneTicketedEvent(saved.ticketedEvent));
      setConfirmDeleteShow(false);
      setNotice(
        saved.publishStatus === 'published'
          ? hasExistingShow
            ? `Saved changes to "${saved.ticketedEvent.title || 'Show'}" live.`
            : `Published "${saved.ticketedEvent.title || 'Show'}" live.`
          : 'Saved show updates for admin review.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save show details.');
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveTicketedShow = async () => {
    if (!canManageLifecycle) return;
    setArchivingShow(true);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const archived = await archiveTicketedShowRecord(token, actor);
      const nextCms: CmsState = {
        ...cms,
        ticketedEvent: archived.ticketedEvent,
        updatedBy: actor.email,
        updatedAt: new Date().toISOString(),
      };
      if (onShowArchived) {
        await onShowArchived(nextCms, archived.previousTitle);
      } else {
        onDraftSaved(nextCms);
      }
      setTicketedForm(cloneTicketedEvent(archived.ticketedEvent));
      setConfirmArchiveShow(false);
      setConfirmDeleteShow(false);
      setNotice(
        `Archived show "${archived.previousTitle}". Removed from public listings while preserving all ticket and payment records.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to archive show.');
    } finally {
      setArchivingShow(false);
    }
  };

  const handleDeleteTicketedShow = async () => {
    if (!canManageLifecycle) return;
    setDeletingShow(true);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const deleted = await deleteTicketedShowRecord(token, actor);
      const nextCms: CmsState = {
        ...cms,
        ticketedEvent: deleted.ticketedEvent,
        updatedBy: actor.email,
        updatedAt: new Date().toISOString(),
      };
      if (onShowDeleted) {
        await onShowDeleted(nextCms, deleted.previousTitle);
      } else {
        onDraftSaved(nextCms);
      }
      setTicketedForm(cloneTicketedEvent(deleted.ticketedEvent));
      setShowDependencies(null);
      setConfirmDeleteShow(false);
      setConfirmArchiveShow(false);
      setNotice(`Deleted live show "${deleted.previousTitle}".`);
    } catch (err) {
      if (err instanceof ShowDependenciesError) {
        setShowDependencies(err.dependencies);
        setConfirmDeleteShow(false);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to delete live show.');
      }
    } finally {
      setDeletingShow(false);
    }
  };

  const handleSelectAssociatedEvent = (eventId: string) => {
    const linked = cms.events.find((ev) => ev.id === eventId);
    setTicketedForm((prev) => ({
      ...prev,
      associatedEventId: eventId,
      ...(linked
        ? {
            title: prev.title || linked.title,
            date: prev.date || linked.date,
            doorsOpen: prev.doorsOpen || linked.time,
            venueName: prev.venueName || linked.venue,
            venueAddress: prev.venueAddress || linked.city,
            description: prev.description || linked.description,
            showStatus: linked.status,
            posterImage: prev.posterImage || linked.posterImage || '',
            posterMediaId: prev.posterMediaId || linked.posterMediaId,
          }
        : {}),
    }));
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[#F5F5F5]">
            Events &amp; Shows
          </h1>
          <p className="mt-1.5 text-sm text-[#888888]">
            Manage live event listings, posters, and ticketed show details.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setSubTab('events');
              setConfirmDeleteShow(false);
              setConfirmArchiveShow(false);
              setNotice(null);
              setError(null);
            }}
            className={`min-h-[38px] rounded-lg px-4 py-2 font-mono text-[11px] tracking-[0.1em] uppercase transition-colors ${
              subTab === 'events'
                ? 'bg-[#F5F5F5] text-[#0A0A0A] font-semibold'
                : 'border border-[#262626] bg-[#0D0D0D] text-[#999999] hover:border-[#3D3D3D] hover:text-[#F5F5F5]'
            }`}
          >
            Events ({cms.events.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('shows');
              setConfirmDelete(false);
              setNotice(null);
              setError(null);
            }}
            className={`min-h-[38px] rounded-lg px-4 py-2 font-mono text-[11px] tracking-[0.1em] uppercase transition-colors ${
              subTab === 'shows'
                ? 'bg-[#F5F5F5] text-[#0A0A0A] font-semibold'
                : 'border border-[#262626] bg-[#0D0D0D] text-[#999999] hover:border-[#3D3D3D] hover:text-[#F5F5F5]'
            }`}
          >
            Shows &amp; Tickets ({eventsSummary.hasShow ? '1' : '0'})
          </button>
        </div>
      </div>

      {canManageLifecycle ? (
        <ActiveEventsCleanupPanel
          getToken={getToken}
          onCleanupApplied={async (result) => {
            setConfirmDelete(false);
            setConfirmArchiveShow(false);
            setConfirmDeleteShow(false);
            setShowDependencies(null);
            setIsNew(false);
            if (onBulkCleanupApplied) {
              await onBulkCleanupApplied(result);
            }
            setNotice(
              `Bulk cleanup finished: ${result.summary.deleted} deleted, ${result.summary.archived} archived/unpublished, ${result.summary.skipped} skipped.`
            );
          }}
        />
      ) : null}

      {notice ? (
        <p
          role="status"
          className="rounded-lg border border-[#2C2C2C] bg-[#121212] px-4 py-3 text-xs text-[#F5F5F5]"
        >
          {notice}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[#444444] bg-[#161616] px-4 py-3 text-xs text-[#F5F5F5]"
        >
          {error}
        </p>
      ) : null}

      {subTab === 'events' ? (
        <>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div role="group" aria-label="Filter events by visibility" className="flex flex-wrap gap-1.5">
              {(['all', ...PUBLISH_STATUSES] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`min-h-[34px] rounded-md px-3.5 py-1.5 font-mono text-[11px] tracking-[0.1em] uppercase transition-colors ${
                    statusFilter === status
                      ? 'bg-[#F5F5F5] text-[#0A0A0A] font-semibold'
                      : 'border border-[#242424] bg-[#0D0D0D] text-[#888888] hover:border-[#3A3A3A] hover:text-[#F5F5F5]'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative sm:w-64">
                <label htmlFor="events-admin-search" className="sr-only">
                  Search events
                </label>
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#666666]"
                  aria-hidden="true"
                />
                <input
                  id="events-admin-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search events..."
                  className="h-10 w-full rounded-lg border border-[#242424] bg-[#0D0D0D] pl-9 pr-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  const fresh = createEmptyEvent();
                  setSelectedId(fresh.id);
                  setEventForm(fresh);
                  setIsNew(true);
                  setConfirmDelete(false);
                  setNotice(null);
                  setError(null);
                }}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg bg-[#F5F5F5] px-5 py-2 text-xs font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Event</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-8 xl:grid-cols-12">
            <div className="xl:col-span-4 space-y-2">
              {filteredEvents.length === 0 ? (
                <div className="rounded-xl border border-[#202020] bg-[#0D0D0D] p-8 text-center">
                  <p className="text-sm text-[#BBBBBB]">
                    {cms.events.length === 0
                      ? 'No scheduled event listings yet.'
                      : 'No events match this filter.'}
                  </p>
                  {cms.events.length === 0 && eventsSummary.hasShow ? (
                    <div className="mt-4 space-y-2.5 border-t border-[#1E1E1E] pt-4">
                      <p className="text-xs text-[#888888]">
                        1 {eventsSummary.isShowArchived ? 'archived' : 'live'} show (&ldquo;
                        {cms.ticketedEvent.title}&rdquo;) is stored under Shows &amp; Tickets.
                      </p>
                      <button
                        type="button"
                        onClick={() => setSubTab('shows')}
                        className="min-h-[34px] rounded-md border border-[#2E2E2E] px-3.5 py-1.5 font-mono text-[10px] tracking-[0.1em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5]"
                      >
                        Open Shows &amp; Tickets
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                filteredEvents.map((ev) => {
                  const active = ev.id === selectedId && !isNew;
                  const status = ev.publishStatus ?? 'draft';
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(ev.id);
                        setEventForm({ ...ev });
                        setIsNew(false);
                        setConfirmDelete(false);
                        setNotice(null);
                        setError(null);
                      }}
                      className={`w-full rounded-xl border p-4 text-left transition-colors ${
                        active
                          ? 'border-[#F5F5F5] bg-[#131313]'
                          : 'border-[#202020] bg-[#0C0C0C] hover:border-[#383838]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-[#777777] uppercase">
                          {ev.date}
                        </span>
                        <span
                          className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase shrink-0 ${STATUS_BADGE_CLASSES[status]}`}
                        >
                          {status}
                        </span>
                      </div>
                      <p className="mt-2 font-display text-base font-medium text-[#F5F5F5] truncate">
                        {ev.title}
                      </p>
                      <p className="mt-0.5 text-xs text-[#888888] truncate">
                        {ev.venue} · {ev.city}
                      </p>
                    </button>
                  );
                })
              )}
            </div>

            <div className="xl:col-span-8">
              {eventForm ? (
                <form
                  onSubmit={handleSaveEvent}
                  className="space-y-6 rounded-xl border border-[#222222] bg-[#0D0D0D] p-6 sm:p-7"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E1E1E] pb-5">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
                          {eventForm.title || (isNew ? 'New Event' : 'Edit Event')}
                        </h2>
                        {!isNew ? (
                          <span
                            className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase ${STATUS_BADGE_CLASSES[eventForm.publishStatus ?? 'draft']}`}
                          >
                            {eventForm.publishStatus ?? 'draft'}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs text-[#777777]">
                        {isNew ? 'Add event details to publish live.' : 'Update event details below.'}
                      </p>
                    </div>

                    {canManageLifecycle && !isNew ? (
                      confirmDelete ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={deleting}
                            onClick={() => void handleDeleteEvent()}
                            className="min-h-[34px] rounded-md bg-[#F5F5F5] px-3 py-1 font-mono text-[10px] font-semibold uppercase text-[#0A0A0A]"
                          >
                            {deleting ? 'Deleting...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="min-h-[34px] rounded-md border border-[#2E2E2E] px-3 py-1 font-mono text-[10px] uppercase text-[#CCCCCC]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#2A2A2A] px-3 py-1.5 font-mono text-[10px] uppercase text-[#999999] hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      )
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="ev-title"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                      >
                        Event Name *
                      </label>
                      <input
                        id="ev-title"
                        type="text"
                        required
                        value={eventForm.title}
                        onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
                        placeholder="Event title"
                        className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ev-status"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                      >
                        Status
                      </label>
                      <select
                        id="ev-status"
                        value={eventForm.status}
                        onChange={(e) =>
                          setEventForm({ ...eventForm, status: e.target.value as EventStatus })
                        }
                        className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      >
                        {EVENT_STATUSES.map((st) => (
                          <option key={st} value={st} className="bg-[#0A0A0A]">
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="ev-date"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                      >
                        Date *
                      </label>
                      <input
                        id="ev-date"
                        type="text"
                        required
                        value={eventForm.date}
                        placeholder="2027-02-14"
                        onChange={(e) => setEventForm({ ...eventForm, date: e.target.value })}
                        className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 font-mono text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ev-time"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                      >
                        Time *
                      </label>
                      <input
                        id="ev-time"
                        type="text"
                        required
                        value={eventForm.time}
                        onChange={(e) => setEventForm({ ...eventForm, time: e.target.value })}
                        className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 font-mono text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ev-ticket-path"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                      >
                        Ticketing Link
                      </label>
                      <input
                        id="ev-ticket-path"
                        type="text"
                        value={eventForm.ticketPath}
                        onChange={(e) => setEventForm({ ...eventForm, ticketPath: e.target.value })}
                        className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 font-mono text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="ev-venue"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                      >
                        Venue *
                      </label>
                      <input
                        id="ev-venue"
                        type="text"
                        required
                        value={eventForm.venue}
                        onChange={(e) => setEventForm({ ...eventForm, venue: e.target.value })}
                        className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ev-city"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                      >
                        City *
                      </label>
                      <input
                        id="ev-city"
                        type="text"
                        required
                        value={eventForm.city}
                        onChange={(e) => setEventForm({ ...eventForm, city: e.target.value })}
                        className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>
                  </div>

                  <CmsImageField
                    label="Event Poster (3:4)"
                    description="Vertical poster shown on the Events page."
                    mediaId={eventForm.posterMediaId}
                    imageUrl={eventForm.posterImage}
                    aspectClass="aspect-[3/4]"
                    category="Event posters"
                    associatedEntityType="event"
                    associatedEntityId={eventForm.id}
                    mediaItems={mediaItems}
                    getToken={getToken}
                    actor={actor}
                    onLibraryChanged={onLibraryChanged}
                    onAssign={async (media) => {
                      setEventForm((prev) =>
                        prev ? { ...prev, posterMediaId: media.id, posterImage: media.url } : prev
                      );
                    }}
                    onRemove={async () => {
                      setEventForm((prev) =>
                        prev ? { ...prev, posterMediaId: undefined, posterImage: undefined } : prev
                      );
                    }}
                  />

                  <div>
                    <label
                      htmlFor="ev-lineup"
                      className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                    >
                      Lineup Note
                    </label>
                    <input
                      id="ev-lineup"
                      type="text"
                      value={eventForm.lineupNote}
                      onChange={(e) => setEventForm({ ...eventForm, lineupNote: e.target.value })}
                      placeholder="Performing artists or session details"
                      className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="ev-description"
                      className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                    >
                      Description *
                    </label>
                    <textarea
                      id="ev-description"
                      rows={3}
                      required
                      value={eventForm.description}
                      onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })}
                      className="mt-1.5 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] p-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E1E1E] pt-5">
                    <p className="text-xs text-[#777777]">{actionConfig.helperText}</p>
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex min-h-[42px] items-center rounded-lg bg-[#F5F5F5] px-6 py-2.5 text-xs font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {saving ? actionConfig.savingLabel : actionConfig.idleLabel}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="rounded-xl border border-[#202020] bg-[#0D0D0D] p-12 text-center">
                  <p className="font-display text-base text-[#F5F5F5]">
                    Select an event or add a new one.
                  </p>
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        /* Shows & Tickets Showcase Editor */
        <form
          onSubmit={handleSaveTicketedShowcase}
          className="space-y-6 rounded-xl border border-[#222222] bg-[#0D0D0D] p-6 sm:p-7"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E1E1E] pb-5">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
                  Featured Show &amp; Tickets
                </h2>
                {hasExistingShow ? (
                  <span
                    className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase ${
                      isShowArchived ? STATUS_BADGE_CLASSES.archived : STATUS_BADGE_CLASSES.published
                    }`}
                  >
                    {isShowArchived ? 'Archived' : 'Live'}
                  </span>
                ) : hasClearableShow ? (
                  <span
                    className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase ${STATUS_BADGE_CLASSES.draft}`}
                  >
                    Draft
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-[#777777]">
                {isShowArchived
                  ? 'Hidden from public listings and new bookings. Ticket and payment history is preserved.'
                  : `Updates the live Tickets page directly with venue details, status, description, and ${ticketedForm.categories.length} ticket ${ticketedForm.categories.length === 1 ? 'tier' : 'tiers'}.`}
              </p>
            </div>

            {canManageLifecycle && hasClearableShow ? (
              <div className="flex flex-wrap items-center gap-2">
                {!isShowArchived ? (
                  confirmArchiveShow ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={archivingShow}
                        onClick={() => void handleArchiveTicketedShow()}
                        className="min-h-[34px] rounded-md bg-[#F5F5F5] px-3 py-1 font-mono text-[10px] font-semibold uppercase text-[#0A0A0A] disabled:opacity-50"
                      >
                        {archivingShow ? 'Archiving...' : 'Confirm Archive'}
                      </button>
                      <button
                        type="button"
                        disabled={archivingShow}
                        onClick={() => setConfirmArchiveShow(false)}
                        className="min-h-[34px] rounded-md border border-[#2E2E2E] px-3 py-1 font-mono text-[10px] uppercase text-[#CCCCCC]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmArchiveShow(true);
                        setConfirmDeleteShow(false);
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#2A2A2A] px-3 py-1.5 font-mono text-[10px] uppercase text-[#CCCCCC] hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
                    >
                      <Archive className="h-3 w-3" aria-hidden="true" />
                      <span>Archive Show</span>
                    </button>
                  )
                ) : null}

                {showDependencies?.hasDependencies ? (
                  <span
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#222222] bg-[#0A0A0A] px-3 py-1.5 font-mono text-[10px] uppercase text-[#666666]"
                    title={formatDependentRecordsMessage(showDependencies)}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>Delete Locked</span>
                  </span>
                ) : confirmDeleteShow ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={deletingShow || loadingDependencies}
                      onClick={() => void handleDeleteTicketedShow()}
                      className="min-h-[34px] rounded-md bg-[#F5F5F5] px-3 py-1 font-mono text-[10px] font-semibold uppercase text-[#0A0A0A] disabled:opacity-50"
                    >
                      {deletingShow ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      disabled={deletingShow}
                      onClick={() => setConfirmDeleteShow(false)}
                      className="min-h-[34px] rounded-md border border-[#2E2E2E] px-3 py-1 font-mono text-[10px] uppercase text-[#CCCCCC]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={loadingDependencies}
                    onClick={() => {
                      setConfirmDeleteShow(true);
                      setConfirmArchiveShow(false);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#2A2A2A] px-3 py-1.5 font-mono text-[10px] uppercase text-[#999999] hover:border-[#F5F5F5] hover:text-[#F5F5F5] disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>{loadingDependencies ? 'Checking...' : 'Delete Live Show'}</span>
                  </button>
                )}
              </div>
            ) : null}
          </div>

          {canManageLifecycle && hasClearableShow && showDependencies?.hasDependencies ? (
            <div className="rounded-lg border border-[#2C2C2C] bg-[#101010] px-4 py-3 text-xs text-[#CCCCCC]">
              <p className="font-mono text-[10px] tracking-[0.12em] text-[#F5F5F5] uppercase">
                Historical Records Protected
              </p>
              <p className="mt-1 leading-relaxed text-[#AAAAAA]">
                {formatDependentRecordsMessage(showDependencies)}
              </p>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="tk-title"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Show Title
              </label>
              <input
                id="tk-title"
                type="text"
                value={ticketedForm.title}
                onChange={(e) => setTicketedForm({ ...ticketedForm, title: e.target.value })}
                placeholder="Live show name"
                className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="tk-show-status"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Show Status
              </label>
              <select
                id="tk-show-status"
                value={ticketedForm.showStatus ?? 'Announced'}
                onChange={(e) =>
                  setTicketedForm({
                    ...ticketedForm,
                    showStatus: e.target.value as EventStatus,
                  })
                }
                className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
              >
                {EVENT_STATUSES.map((st) => (
                  <option key={st} value={st} className="bg-[#0A0A0A]">
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="tk-subtitle"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Subtitle
              </label>
              <input
                id="tk-subtitle"
                type="text"
                value={ticketedForm.subtitle}
                onChange={(e) => setTicketedForm({ ...ticketedForm, subtitle: e.target.value })}
                placeholder="Short one-line summary"
                className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="tk-associated-event"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Associated Event
              </label>
              <select
                id="tk-associated-event"
                value={ticketedForm.associatedEventId ?? ''}
                onChange={(e) => handleSelectAssociatedEvent(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
              >
                <option value="" className="bg-[#0A0A0A]">
                  None / Standalone Show
                </option>
                {cms.events.map((ev) => (
                  <option key={ev.id} value={ev.id} className="bg-[#0A0A0A]">
                    {ev.title} ({ev.date})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="tk-date"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Date
              </label>
              <input
                id="tk-date"
                type="text"
                value={ticketedForm.date}
                onChange={(e) => setTicketedForm({ ...ticketedForm, date: e.target.value })}
                className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="tk-doors"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Doors Open
              </label>
              <input
                id="tk-doors"
                type="text"
                value={ticketedForm.doorsOpen}
                onChange={(e) => setTicketedForm({ ...ticketedForm, doorsOpen: e.target.value })}
                className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="tk-age"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Entry / Age Note
              </label>
              <input
                id="tk-age"
                type="text"
                value={ticketedForm.ageRestriction}
                onChange={(e) =>
                  setTicketedForm({ ...ticketedForm, ageRestriction: e.target.value })
                }
                className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="tk-venue-name"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Venue Name
              </label>
              <input
                id="tk-venue-name"
                type="text"
                value={ticketedForm.venueName}
                onChange={(e) => setTicketedForm({ ...ticketedForm, venueName: e.target.value })}
                className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="tk-address"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Venue Address
              </label>
              <input
                id="tk-address"
                type="text"
                value={ticketedForm.venueAddress}
                onChange={(e) => setTicketedForm({ ...ticketedForm, venueAddress: e.target.value })}
                className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="tk-description"
              className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
            >
              Show Description
            </label>
            <textarea
              id="tk-description"
              rows={3}
              value={ticketedForm.description ?? ''}
              onChange={(e) => setTicketedForm({ ...ticketedForm, description: e.target.value })}
              placeholder="Overview shown on the Tickets page..."
              className="mt-1.5 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] p-3.5 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
            />
          </div>

          <CmsImageField
            label="Show Poster (3:4)"
            description="Vertical poster shown on the Tickets page."
            mediaId={ticketedForm.posterMediaId}
            imageUrl={ticketedForm.posterImage}
            aspectClass="aspect-[3/4]"
            category="Event posters"
            associatedEntityType="event"
            associatedEntityId={ticketedForm.id || 'chenab-live-event'}
            mediaItems={mediaItems}
            getToken={getToken}
            actor={actor}
            onLibraryChanged={onLibraryChanged}
            onAssign={async (media) => {
              setTicketedForm((prev) => ({
                ...prev,
                posterMediaId: media.id,
                posterImage: media.url,
              }));
            }}
            onRemove={async () => {
              setTicketedForm((prev) => ({
                ...prev,
                posterMediaId: undefined,
                posterImage: '',
              }));
            }}
          />

          {/* Ticket Categories */}
          <div className="space-y-3 border-t border-[#1E1E1E] pt-5">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase">
                Ticket Categories ({ticketedForm.categories.length})
              </p>
              <button
                type="button"
                onClick={() =>
                  setTicketedForm({
                    ...ticketedForm,
                    categories: [...ticketedForm.categories, createEmptyTicketCategory()],
                  })
                }
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2C2C2C] px-3 py-1 font-mono text-[10px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Add Tier</span>
              </button>
            </div>

            {ticketedForm.categories.length === 0 ? (
              <p className="rounded-lg border border-[#1E1E1E] bg-[#0A0A0A] p-4 text-xs text-[#777777]">
                No ticket categories configured yet.
              </p>
            ) : (
              <div className="space-y-3">
                {ticketedForm.categories.map((cat, idx) => (
                  <div
                    key={cat.id}
                    className="grid grid-cols-1 gap-3 rounded-xl border border-[#222222] bg-[#0A0A0A] p-4 sm:grid-cols-12 sm:items-end"
                  >
                    <div className="sm:col-span-3">
                      <label className="block font-mono text-[10px] text-[#888888] uppercase">
                        Tier Name
                      </label>
                      <input
                        type="text"
                        value={cat.name}
                        onChange={(e) =>
                          setTicketedForm({
                            ...ticketedForm,
                            categories: ticketedForm.categories.map((c, i) =>
                              i === idx ? { ...c, name: e.target.value } : c
                            ),
                          })
                        }
                        className="mt-1 h-9 w-full rounded-md border border-[#262626] bg-[#0D0D0D] px-2.5 text-xs text-[#F5F5F5]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block font-mono text-[10px] text-[#888888] uppercase">
                        Description
                      </label>
                      <input
                        type="text"
                        value={cat.description}
                        onChange={(e) =>
                          setTicketedForm({
                            ...ticketedForm,
                            categories: ticketedForm.categories.map((c, i) =>
                              i === idx ? { ...c, description: e.target.value } : c
                            ),
                          })
                        }
                        className="mt-1 h-9 w-full rounded-md border border-[#262626] bg-[#0D0D0D] px-2.5 text-xs text-[#F5F5F5]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-mono text-[10px] text-[#888888] uppercase">
                        Price (INR)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={cat.priceInr}
                        onChange={(e) =>
                          setTicketedForm({
                            ...ticketedForm,
                            categories: ticketedForm.categories.map((c, i) =>
                              i === idx ? { ...c, priceInr: Number(e.target.value) } : c
                            ),
                          })
                        }
                        className="mt-1 h-9 w-full rounded-md border border-[#262626] bg-[#0D0D0D] px-2.5 font-mono text-xs text-[#F5F5F5]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-mono text-[10px] text-[#888888] uppercase">
                        Inventory
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={cat.availableQuantity}
                        onChange={(e) =>
                          setTicketedForm({
                            ...ticketedForm,
                            categories: ticketedForm.categories.map((c, i) =>
                              i === idx ? { ...c, availableQuantity: Number(e.target.value) } : c
                            ),
                          })
                        }
                        className="mt-1 h-9 w-full rounded-md border border-[#262626] bg-[#0D0D0D] px-2.5 font-mono text-xs text-[#F5F5F5]"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 sm:col-span-2">
                      <div className="w-16">
                        <label className="block font-mono text-[10px] text-[#888888] uppercase">
                          Max/Ord
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={cat.maxPerOrder}
                          onChange={(e) =>
                            setTicketedForm({
                              ...ticketedForm,
                              categories: ticketedForm.categories.map((c, i) =>
                                i === idx ? { ...c, maxPerOrder: Number(e.target.value) } : c
                              ),
                            })
                          }
                          className="mt-1 h-9 w-full rounded-md border border-[#262626] bg-[#0D0D0D] px-2 font-mono text-xs text-[#F5F5F5]"
                        />
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${cat.name}`}
                        onClick={() =>
                          setTicketedForm({
                            ...ticketedForm,
                            categories: ticketedForm.categories.filter((_, i) => i !== idx),
                          })
                        }
                        className="mt-4 inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#262626] text-[#888888] hover:text-[#F5F5F5]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Booking Notes */}
          <div className="space-y-3 border-t border-[#1E1E1E] pt-5">
            <p className="font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase">
              Booking Notes ({ticketedForm.bookingNotes.length})
            </p>
            {ticketedForm.bookingNotes.length > 0 ? (
              <ul className="space-y-2">
                {ticketedForm.bookingNotes.map((note, idx) => (
                  <li
                    key={`${idx}-${note.slice(0, 12)}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#1E1E1E] bg-[#0A0A0A] px-3.5 py-2 text-xs text-[#CCCCCC]"
                  >
                    <span className="min-w-0 flex-1">{note}</span>
                    <button
                      type="button"
                      aria-label="Remove booking note"
                      onClick={() =>
                        setTicketedForm({
                          ...ticketedForm,
                          bookingNotes: ticketedForm.bookingNotes.filter((_, i) => i !== idx),
                        })
                      }
                      className="text-[#777777] hover:text-[#F5F5F5]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex gap-2">
              <input
                type="text"
                value={newBookingNote}
                onChange={(e) => setNewBookingNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (!newBookingNote.trim()) return;
                    setTicketedForm({
                      ...ticketedForm,
                      bookingNotes: [...ticketedForm.bookingNotes, newBookingNote.trim()],
                    });
                    setNewBookingNote('');
                  }
                }}
                placeholder="Add entry or booking note..."
                className="h-9 flex-1 rounded-lg border border-[#262626] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newBookingNote.trim()) return;
                  setTicketedForm({
                    ...ticketedForm,
                    bookingNotes: [...ticketedForm.bookingNotes, newBookingNote.trim()],
                  });
                  setNewBookingNote('');
                }}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-[#2C2C2C] px-3.5 font-mono text-[10px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Add</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E1E1E] pt-5">
            <p className="text-xs text-[#777777]">
              {canManageLifecycle
                ? hasExistingShow
                  ? 'Updates this show directly on the live Tickets page.'
                  : 'Publishes this show live to the Tickets page.'
                : 'Saves updates locally. Admin or Super Admin role is required to publish live.'}
            </p>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[42px] items-center rounded-lg bg-[#F5F5F5] px-6 py-2.5 text-xs font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {saving
                ? hasExistingShow
                  ? 'Saving Changes...'
                  : 'Publishing...'
                : canManageLifecycle
                  ? hasExistingShow
                    ? 'Save Changes'
                    : 'Publish'
                  : 'Save Changes'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
