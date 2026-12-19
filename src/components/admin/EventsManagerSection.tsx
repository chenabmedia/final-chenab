import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { deleteCmsEntityRecord, saveCmsEntityRecord, saveDraftCms } from '../../lib/adminApi';
import { getEntityPublishActionConfig, upsertEntityInCmsState } from '../../lib/cmsPublishing';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import type { EventStatus, TicketCategory } from '../../types/domain';
import type { CmsEvent, CmsState, CmsTicketedEvent, MediaItem, PublishStatus } from '../../types/media';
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
  ) => void;
  onLibraryChanged: (nextItems: MediaItem[], refreshAll?: boolean) => void;
}

const EVENT_STATUSES: EventStatus[] = ['Announced', 'Tickets Pending', 'Tickets Live', 'Archive'];
const PUBLISH_STATUSES: PublishStatus[] = ['draft', 'published', 'archived'];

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

export function EventsManagerSection({
  getToken,
  actor,
  cms,
  mediaItems,
  onDraftSaved,
  onEntitySaved,
  onLibraryChanged,
}: EventsManagerSectionProps) {
  const canManageLifecycle = actor.role === 'super_admin' || actor.role === 'admin';
  const [subTab, setSubTab] = useState<'events' | 'ticketing'>('events');
  const [statusFilter, setStatusFilter] = useState<'all' | PublishStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(cms.events[0]?.id ?? null);
  const [eventForm, setEventForm] = useState<CmsEvent | null>(cms.events[0] ?? null);
  const [isNew, setIsNew] = useState(false);

  useEffect(() => {
    if (!eventForm && !isNew && cms.events.length > 0) {
      const first = cms.events[0];
      setSelectedId(first.id);
      setEventForm({ ...first });
    }
  }, [cms.events, eventForm, isNew]);

  const [ticketedForm, setTicketedForm] = useState<CmsTicketedEvent>(() => ({
    ...cms.ticketedEvent,
    bookingNotes: [...(cms.ticketedEvent.bookingNotes ?? [])],
    categories: (cms.ticketedEvent.categories ?? []).map((c) => ({ ...c })),
  }));

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
    canManageLifecycle,
  });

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

    const rawSlug =
      eventForm.slug.trim() ||
      eventForm.title
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
    const cleanSlug = rawSlug || eventForm.id;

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

      const persistedEvent: CmsEvent = {
        ...normalized,
        publishStatus: saved.publishStatus,
      };
      const nextCms = upsertEntityInCmsState(cms, 'events', persistedEvent, actor.email);
      const refreshPublic =
        actionConfig.mode === 'publish' ||
        previousEvent?.publishStatus === 'published' ||
        saved.publishStatus === 'published';

      if (onEntitySaved) {
        onEntitySaved(nextCms, {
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
          ? `Published event "${persistedEvent.title}" live.`
          : saved.publishStatus === 'archived'
            ? `Archived event "${persistedEvent.title}".`
            : `Saved event "${persistedEvent.title}" to Firestore draft.`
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
          onEntitySaved(nextCms, {
            entityLabel: `event "${existing.title}"`,
            publishStatus: 'archived',
            refreshPublic: existing.publishStatus === 'published',
          });
        } else {
          onDraftSaved(nextCms);
        }
        setEventForm(remaining[0] ?? null);
        setSelectedId(remaining[0]?.id ?? null);
      } else {
        setEventForm(cms.events[0] ?? null);
        setSelectedId(cms.events[0]?.id ?? null);
      }
      setConfirmDelete(false);
      setIsNew(false);
      setNotice('Event deleted.');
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
      date: ticketedForm.date.trim(),
      doorsOpen: ticketedForm.doorsOpen.trim(),
      venueName: ticketedForm.venueName.trim(),
      venueAddress: ticketedForm.venueAddress.trim(),
      ageRestriction: ticketedForm.ageRestriction.trim(),
      bookingNotes: ticketedForm.bookingNotes.filter((n) => n.trim().length > 0),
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

    const nextCms: CmsState = {
      ...cms,
      ticketedEvent: cleaned,
      updatedBy: actor.email,
      updatedAt: new Date().toISOString(),
    };

    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await saveDraftCms(token, actor, nextCms);
      onDraftSaved(nextCms);
      setTicketedForm(cleaned);
      setNotice('Saved live ticketing showcase & categories to Firestore draft.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save ticketed event configuration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#222222] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
            Live Shows · Firestore events &amp; /ticket
          </p>
          <h1 className="mt-2 font-display text-3xl font-medium text-[#F5F5F5]">
            Events Management
          </h1>
          <p className="mt-2 text-sm text-[#999999]">
            Manage concert listings, lineups, event posters, and live ticket categories on /ticket.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSubTab('events')}
            className={`min-h-[40px] px-4 py-2 font-mono text-[11px] tracking-[0.12em] uppercase ${
              subTab === 'events'
                ? 'bg-[#F5F5F5] text-[#0A0A0A] font-semibold'
                : 'border border-[#2E2E2E] text-[#CCCCCC] hover:border-[#F5F5F5]'
            }`}
          >
            Event Listings ({cms.events.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('ticketing')}
            className={`min-h-[40px] px-4 py-2 font-mono text-[11px] tracking-[0.12em] uppercase ${
              subTab === 'ticketing'
                ? 'bg-[#F5F5F5] text-[#0A0A0A] font-semibold'
                : 'border border-[#2E2E2E] text-[#CCCCCC] hover:border-[#F5F5F5]'
            }`}
          >
            /ticket Categories ({ticketedForm.categories.length})
          </button>
        </div>
      </div>

      {notice ? (
        <p role="status" className="border border-[#2E2E2E] bg-[#111111] px-4 py-3 text-xs text-[#F5F5F5]">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="border border-[#3A3A3A] bg-[#141414] px-4 py-3 text-xs text-[#F5F5F5]">
          {error}
        </p>
      ) : null}

      {subTab === 'events' ? (
        <>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div role="group" aria-label="Filter events by publish status" className="flex flex-wrap gap-1.5">
              {(['all', ...PUBLISH_STATUSES] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`min-h-[36px] px-3 py-1.5 font-mono text-[11px] tracking-[0.12em] uppercase ${
                    statusFilter === status
                      ? 'bg-[#F5F5F5] text-[#0A0A0A]'
                      : 'border border-[#242424] bg-[#0D0D0D] text-[#999999] hover:text-[#F5F5F5]'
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
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777777]"
                  aria-hidden="true"
                />
                <input
                  id="events-admin-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search title, venue, city..."
                  className="h-10 w-full border border-[#262626] bg-[#0D0D0D] pl-9 pr-3 text-xs text-[#F5F5F5] placeholder:text-[#666666] focus:border-[#F5F5F5] focus:outline-none"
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
                className="inline-flex min-h-[40px] shrink-0 items-center gap-2 bg-[#F5F5F5] px-5 py-2 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Event</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-8 xl:grid-cols-12">
            <div className="xl:col-span-4 space-y-2">
              {filteredEvents.length === 0 ? (
                <div className="border border-[#222222] bg-[#0D0D0D] p-8 text-center">
                  <p className="text-sm text-[#CCCCCC]">
                    {cms.events.length === 0 ? 'No events created yet.' : 'No events match this filter.'}
                  </p>
                </div>
              ) : (
                filteredEvents.map((ev) => {
                  const active = ev.id === selectedId && !isNew;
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
                      className={`w-full border p-4 text-left transition-colors ${
                        active
                          ? 'border-[#F5F5F5] bg-[#141414]'
                          : 'border-[#222222] bg-[#0D0D0D] hover:border-[#444444]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase">
                        <span className="text-[#888888]">{ev.date}</span>
                        <span className="border border-[#2A2A2A] px-2 py-0.5 text-[#CCCCCC]">
                          {ev.publishStatus ?? 'draft'}
                        </span>
                      </div>
                      <p className="mt-1.5 font-display text-base font-medium text-[#F5F5F5] truncate">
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
                  className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#202020] pb-4">
                    <div>
                      <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
                        {isNew ? 'Creating New Event' : `Editing · ${eventForm.id}`}
                      </p>
                      <h2 className="mt-1 font-display text-xl font-medium text-[#F5F5F5]">
                        {eventForm.title || 'Untitled Event'}
                      </h2>
                    </div>

                    {canManageLifecycle && !isNew ? (
                      confirmDelete ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={deleting}
                            onClick={() => void handleDeleteEvent()}
                            className="min-h-[34px] bg-[#F5F5F5] px-3 py-1 font-mono text-[10px] font-semibold uppercase text-[#0A0A0A]"
                          >
                            {deleting ? 'Deleting...' : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="min-h-[34px] border border-[#2E2E2E] px-3 py-1 font-mono text-[10px] uppercase text-[#CCCCCC]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 border border-[#2E2E2E] px-3 py-1.5 font-mono text-[10px] uppercase text-[#AAAAAA] hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      )
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="ev-title"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                      >
                        Event Title *
                      </label>
                      <input
                        id="ev-title"
                        type="text"
                        required
                        value={eventForm.title}
                        onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
                        className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ev-publish-status"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                      >
                        Publish Status
                      </label>
                      <select
                        id="ev-publish-status"
                        disabled={!canManageLifecycle}
                        value={eventForm.publishStatus ?? 'draft'}
                        onChange={(e) =>
                          setEventForm({
                            ...eventForm,
                            publishStatus: e.target.value as PublishStatus,
                          })
                        }
                        className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs uppercase text-[#F5F5F5] disabled:opacity-50"
                      >
                        {PUBLISH_STATUSES.map((s) => (
                          <option key={s} value={s} className="bg-[#0A0A0A]">
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="ev-date"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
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
                        className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ev-time"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                      >
                        Time *
                      </label>
                      <input
                        id="ev-time"
                        type="text"
                        required
                        value={eventForm.time}
                        onChange={(e) => setEventForm({ ...eventForm, time: e.target.value })}
                        className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ev-status"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                      >
                        Event Status
                      </label>
                      <select
                        id="ev-status"
                        value={eventForm.status}
                        onChange={(e) =>
                          setEventForm({ ...eventForm, status: e.target.value as EventStatus })
                        }
                        className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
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
                        htmlFor="ev-venue"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                      >
                        Venue *
                      </label>
                      <input
                        id="ev-venue"
                        type="text"
                        required
                        value={eventForm.venue}
                        onChange={(e) => setEventForm({ ...eventForm, venue: e.target.value })}
                        className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ev-city"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                      >
                        City *
                      </label>
                      <input
                        id="ev-city"
                        type="text"
                        required
                        value={eventForm.city}
                        onChange={(e) => setEventForm({ ...eventForm, city: e.target.value })}
                        className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ev-ticket-path"
                        className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                      >
                        Ticket Path / Link
                      </label>
                      <input
                        id="ev-ticket-path"
                        type="text"
                        value={eventForm.ticketPath}
                        onChange={(e) => setEventForm({ ...eventForm, ticketPath: e.target.value })}
                        className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5]"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="ev-lineup"
                      className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                    >
                      Lineup Note
                    </label>
                    <input
                      id="ev-lineup"
                      type="text"
                      value={eventForm.lineupNote}
                      onChange={(e) => setEventForm({ ...eventForm, lineupNote: e.target.value })}
                      className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="ev-description"
                      className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                    >
                      Description *
                    </label>
                    <textarea
                      id="ev-description"
                      rows={3}
                      required
                      value={eventForm.description}
                      onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })}
                      className="mt-1.5 w-full border border-[#2A2A2A] bg-[#0A0A0A] p-3 text-xs text-[#F5F5F5]"
                    />
                  </div>

                  <CmsImageField
                    label="Event Poster (3:4)"
                    description="Vertical poster rendered on /events and /."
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

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#202020] pt-5">
                    <p className="font-mono text-[11px] text-[#777777]">{actionConfig.helperText}</p>
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex min-h-[42px] items-center bg-[#F5F5F5] px-6 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
                    >
                      {saving ? actionConfig.savingLabel : actionConfig.idleLabel}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="border border-[#222222] bg-[#0D0D0D] p-12 text-center">
                  <p className="font-display text-base text-[#F5F5F5]">
                    Select an event or click New Event.
                  </p>
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        /* /ticket Showcase & Category Builder */
        <form
          onSubmit={handleSaveTicketedShowcase}
          className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-6"
        >
          <div className="border-b border-[#202020] pb-4">
            <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
              Featured Ticketing Showcase (/ticket)
            </h2>
            <p className="mt-1 text-xs text-[#888888]">
              Controls the ticketed event details and pricing categories shown on /ticket.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="tk-title"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Show Title
              </label>
              <input
                id="tk-title"
                type="text"
                value={ticketedForm.title}
                onChange={(e) => setTicketedForm({ ...ticketedForm, title: e.target.value })}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
              />
            </div>

            <div>
              <label
                htmlFor="tk-date"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Event Date
              </label>
              <input
                id="tk-date"
                type="text"
                value={ticketedForm.date}
                onChange={(e) => setTicketedForm({ ...ticketedForm, date: e.target.value })}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
              />
            </div>

            <div>
              <label
                htmlFor="tk-doors"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Doors Open
              </label>
              <input
                id="tk-doors"
                type="text"
                value={ticketedForm.doorsOpen}
                onChange={(e) => setTicketedForm({ ...ticketedForm, doorsOpen: e.target.value })}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
              />
            </div>

            <div>
              <label
                htmlFor="tk-venue-name"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Venue Name
              </label>
              <input
                id="tk-venue-name"
                type="text"
                value={ticketedForm.venueName}
                onChange={(e) => setTicketedForm({ ...ticketedForm, venueName: e.target.value })}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
              />
            </div>

            <div>
              <label
                htmlFor="tk-age"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Age Restriction
              </label>
              <input
                id="tk-age"
                type="text"
                value={ticketedForm.ageRestriction}
                onChange={(e) =>
                  setTicketedForm({ ...ticketedForm, ageRestriction: e.target.value })
                }
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="tk-address"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Venue Address
              </label>
              <input
                id="tk-address"
                type="text"
                value={ticketedForm.venueAddress}
                onChange={(e) => setTicketedForm({ ...ticketedForm, venueAddress: e.target.value })}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
              />
            </div>
          </div>

          <CmsImageField
            label="Primary /ticket Event Poster"
            description="Vertical 3:4 poster displayed on /ticket."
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

          {/* Ticket Categories Builder */}
          <div className="border-t border-[#202020] pt-5 space-y-3">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase">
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
                className="inline-flex min-h-[34px] items-center gap-1 border border-[#2E2E2E] px-3 py-1 font-mono text-[10px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Add Tier</span>
              </button>
            </div>

            {ticketedForm.categories.length === 0 ? (
              <p className="border border-[#202020] bg-[#0A0A0A] p-4 text-xs text-[#888888]">
                No ticket categories configured yet. Add a tier when ticket sales open.
              </p>
            ) : (
              <div className="space-y-3">
                {ticketedForm.categories.map((cat, idx) => (
                  <div
                    key={cat.id}
                    className="grid grid-cols-1 gap-3 border border-[#222222] bg-[#0A0A0A] p-4 sm:grid-cols-12 sm:items-end"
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
                        className="mt-1 h-9 w-full border border-[#262626] bg-[#0D0D0D] px-2.5 text-xs text-[#F5F5F5]"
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
                        className="mt-1 h-9 w-full border border-[#262626] bg-[#0D0D0D] px-2.5 text-xs text-[#F5F5F5]"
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
                        className="mt-1 h-9 w-full border border-[#262626] bg-[#0D0D0D] px-2.5 font-mono text-xs text-[#F5F5F5]"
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
                        className="mt-1 h-9 w-full border border-[#262626] bg-[#0D0D0D] px-2.5 font-mono text-xs text-[#F5F5F5]"
                      />
                    </div>
                    <div className="sm:col-span-2 flex items-center justify-between gap-2">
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
                          className="mt-1 h-9 w-full border border-[#262626] bg-[#0D0D0D] px-2 font-mono text-xs text-[#F5F5F5]"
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
                        className="mt-4 inline-flex h-9 w-9 items-center justify-center border border-[#262626] text-[#888888] hover:text-[#F5F5F5]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end border-t border-[#202020] pt-5">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[42px] items-center bg-[#F5F5F5] px-6 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
            >
              {saving ? 'Saving Draft...' : 'Save Ticketing Showcase'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
