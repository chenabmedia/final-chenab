import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Search, Trash2, X } from 'lucide-react';
import { deleteCmsEntityRecord, saveCmsEntityRecord } from '../../lib/adminApi';
import {
  getEntityPublishActionConfig,
  resolveFeaturedArtistEntry,
  resolveReleaseArtistSlug,
  upsertEntityInCmsState,
} from '../../lib/cmsPublishing';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import type { ReleaseTrack, ReleaseType } from '../../types/domain';
import type { CmsRelease, CmsState, MediaItem, PublishStatus } from '../../types/media';
import { CmsImageField } from './CmsImageField';

interface ReleasesManagerSectionProps {
  getToken: () => Promise<string | null>;
  actor: ClientAdminActor;
  cms: CmsState;
  mediaItems: MediaItem[];
  onDraftSaved: (nextCms: CmsState) => void;
  onEntitySaved?: (
    nextCms: CmsState,
    meta: { entityLabel: string; publishStatus: PublishStatus; refreshPublic: boolean }
  ) => Promise<void> | void;
  onLibraryChanged: (nextItems: MediaItem[], refreshAll?: boolean) => void;
}

const RELEASE_TYPES: ReleaseType[] = ['Single', 'EP', 'Album'];
const PUBLISH_STATUSES: PublishStatus[] = ['draft', 'published', 'archived'];

const STATUS_BADGE_CLASSES: Record<PublishStatus, string> = {
  published: 'border-[#3D3D3D] bg-[#F5F5F5] text-[#0A0A0A]',
  draft: 'border-[#2E2E2E] bg-[#161616] text-[#CCCCCC]',
  archived: 'border-[#262626] bg-[#0F0F0F] text-[#777777]',
};

function createEmptyRelease(existingCount: number): CmsRelease {
  return {
    id: `rel-${Date.now().toString(36)}`,
    catalogNumber: `CHN-${String(101 + existingCount).padStart(3, '0')}`,
    title: '',
    artistName: '',
    artistSlug: '',
    featuredArtists: [],
    featuredArtistSlugs: [],
    releaseType: 'Single',
    releaseDate: new Date().toISOString().slice(0, 10),
    streamingUrl: '',
    streamingLabel: 'Listen on Spotify',
    coverImage: '',
    coverMediaId: '',
    artworkPlate: 'plate-01',
    notes: '',
    credits: '',
    tracks: [{ number: '01', title: '', duration: '03:00' }],
    publishStatus: 'draft',
  };
}

function cloneRelease(release: CmsRelease): CmsRelease {
  return {
    ...release,
    featuredArtists: [...(release.featuredArtists ?? [])],
    featuredArtistSlugs: [...(release.featuredArtistSlugs ?? [])],
    tracks: release.tracks.map((t) => ({ ...t })),
  };
}

export function ReleasesManagerSection({
  getToken,
  actor,
  cms,
  mediaItems,
  onDraftSaved,
  onEntitySaved,
  onLibraryChanged,
}: ReleasesManagerSectionProps) {
  const canManageLifecycle = actor.role === 'super_admin' || actor.role === 'admin';
  const [statusFilter, setStatusFilter] = useState<'all' | PublishStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(cms.releases[0]?.id ?? null);
  const [draftForm, setDraftForm] = useState<CmsRelease | null>(
    cms.releases[0] ? cloneRelease(cms.releases[0]) : null
  );
  const [featuredInput, setFeaturedInput] = useState('');
  const [isNew, setIsNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!draftForm && !isNew && cms.releases.length > 0) {
      const first = cms.releases[0];
      setSelectedId(first.id);
      setDraftForm(cloneRelease(first));
    }
  }, [cms.releases, draftForm, isNew]);

  const filteredReleases = useMemo(() => {
    return cms.releases.filter((r) => {
      const st = r.publishStatus ?? 'draft';
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          r.title.toLowerCase().includes(q) ||
          r.catalogNumber.toLowerCase().includes(q) ||
          r.artistName.toLowerCase().includes(q) ||
          (r.featuredArtists?.some((name) => name.toLowerCase().includes(q)) ?? false)
        );
      }
      return true;
    });
  }, [cms.releases, statusFilter, search]);

  const selectRelease = (release: CmsRelease) => {
    setSelectedId(release.id);
    setDraftForm(cloneRelease(release));
    setFeaturedInput('');
    setIsNew(false);
    setConfirmDelete(false);
    setNotice(null);
    setError(null);
  };

  const handleStartNew = () => {
    const fresh = createEmptyRelease(cms.releases.length);
    setSelectedId(fresh.id);
    setDraftForm(fresh);
    setFeaturedInput('');
    setIsNew(true);
    setConfirmDelete(false);
    setNotice(null);
    setError(null);
  };

  const handleAddFeaturedArtist = (rawValue?: string) => {
    if (!draftForm) return;
    const entry = resolveFeaturedArtistEntry(rawValue ?? featuredInput, cms.artists);
    if (!entry) return;
    const existingNames = draftForm.featuredArtists ?? [];
    const existingSlugs = draftForm.featuredArtistSlugs ?? [];
    const alreadyAdded = existingNames.some(
      (n) => n.trim().toLowerCase() === entry.name.toLowerCase()
    );
    if (!alreadyAdded && existingNames.length < 20) {
      setDraftForm({
        ...draftForm,
        featuredArtists: [...existingNames, entry.name],
        featuredArtistSlugs: entry.slug
          ? Array.from(new Set([...existingSlugs, entry.slug]))
          : existingSlugs,
      });
    }
    setFeaturedInput('');
  };

  const handleRemoveFeaturedArtist = (nameToRemove: string) => {
    if (!draftForm) return;
    const nextNames = (draftForm.featuredArtists ?? []).filter((n) => n !== nameToRemove);
    const nextSlugs = Array.from(
      new Set(
        nextNames
          .map((name) => resolveFeaturedArtistEntry(name, cms.artists)?.slug ?? '')
          .filter(Boolean)
      )
    );
    setDraftForm({
      ...draftForm,
      featuredArtists: nextNames,
      featuredArtistSlugs: nextSlugs,
    });
  };

  const handleTrackChange = (index: number, patch: Partial<ReleaseTrack>) => {
    if (!draftForm) return;
    const nextTracks = draftForm.tracks.map((t, i) => (i === index ? { ...t, ...patch } : t));
    setDraftForm({ ...draftForm, tracks: nextTracks });
  };

  const handleMoveTrack = (index: number, direction: -1 | 1) => {
    if (!draftForm) return;
    const nextIdx = index + direction;
    if (nextIdx < 0 || nextIdx >= draftForm.tracks.length) return;
    const copy = [...draftForm.tracks];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    const renumbered = copy.map((t, idx) => ({
      ...t,
      number: String(idx + 1).padStart(2, '0'),
    }));
    setDraftForm({ ...draftForm, tracks: renumbered });
  };

  const actionConfig = getEntityPublishActionConfig({
    entityKind: 'release',
    selectedStatus: draftForm?.publishStatus,
    isNew,
    canManageLifecycle,
  });

  const handleSaveRelease = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draftForm) return;

    if (!draftForm.title.trim() || !draftForm.catalogNumber.trim() || !draftForm.artistName.trim()) {
      setError('Catalog number, title, and primary artist are required.');
      return;
    }

    const cleanedTracks = draftForm.tracks
      .filter((t) => t.title.trim().length > 0)
      .map((t, idx) => ({
        number: t.number.trim() || String(idx + 1).padStart(2, '0'),
        title: t.title.trim(),
        duration: t.duration.trim() || '00:00',
      }));

    if (cleanedTracks.length === 0) {
      setError('Add at least one track with a title.');
      return;
    }

    const cleanArtistSlug = resolveReleaseArtistSlug(draftForm.artistName, cms.artists) || 'artist';
    const featuredArtists = (draftForm.featuredArtists ?? [])
      .map((name) => name.trim())
      .filter(Boolean);
    const featuredArtistSlugs = Array.from(
      new Set(
        featuredArtists
          .map((name) => resolveFeaturedArtistEntry(name, cms.artists)?.slug ?? '')
          .filter(Boolean)
      )
    );

    const existingIndex = cms.releases.findIndex((r) => r.id === draftForm.id);
    const previousRelease = existingIndex >= 0 ? cms.releases[existingIndex] : undefined;
    const sortOrder =
      existingIndex >= 0
        ? (previousRelease?.sortOrder ?? existingIndex)
        : cms.releases.length;

    const normalizedRelease: CmsRelease = {
      ...draftForm,
      catalogNumber: draftForm.catalogNumber.trim(),
      title: draftForm.title.trim(),
      artistName: draftForm.artistName.trim(),
      artistSlug: cleanArtistSlug,
      featuredArtists,
      featuredArtistSlugs,
      releaseDate: draftForm.releaseDate.trim(),
      streamingUrl: draftForm.streamingUrl.trim(),
      streamingLabel: draftForm.streamingLabel.trim() || 'Listen',
      notes: draftForm.notes.trim(),
      credits: draftForm.credits?.trim() || '',
      tracks: cleanedTracks,
      publishStatus: actionConfig.effectiveRequestedStatus,
      sortOrder,
      isSamplePlaceholder: false,
    };

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const saved = await saveCmsEntityRecord(token, actor, {
        entityType: 'releases',
        entity: normalizedRelease,
        sortOrder,
        mode: actionConfig.mode,
      });

      const returnedEntity = saved.entity as CmsRelease | undefined;
      const persistedRelease: CmsRelease = cloneRelease({
        ...normalizedRelease,
        ...(returnedEntity ?? {}),
        publishStatus: saved.publishStatus,
      });
      const nextCms = upsertEntityInCmsState(cms, 'releases', persistedRelease, actor.email);
      const refreshPublic =
        actionConfig.mode === 'publish' ||
        previousRelease?.publishStatus === 'published' ||
        saved.publishStatus === 'published';

      if (onEntitySaved) {
        await onEntitySaved(nextCms, {
          entityLabel: `release "${persistedRelease.title}"`,
          publishStatus: saved.publishStatus,
          refreshPublic,
        });
      } else {
        onDraftSaved(nextCms);
      }

      setIsNew(false);
      setDraftForm(persistedRelease);
      setNotice(
        saved.publishStatus === 'published'
          ? isNew
            ? `Published "${persistedRelease.title}" live.`
            : `Saved changes to "${persistedRelease.title}".`
          : saved.publishStatus === 'archived'
            ? `Saved changes to archived release "${persistedRelease.title}".`
            : `Saved changes to draft release "${persistedRelease.title}".`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save release.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRelease = async () => {
    if (!draftForm || !canManageLifecycle) return;
    setDeleting(true);
    setError(null);
    try {
      const existing = cms.releases.find((r) => r.id === draftForm.id);
      if (existing) {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        await deleteCmsEntityRecord(token, actor, 'releases', draftForm.id);
        const remaining = cms.releases.filter((r) => r.id !== draftForm.id);
        const nextCms: CmsState = {
          ...cms,
          releases: remaining,
          updatedBy: actor.email,
          updatedAt: new Date().toISOString(),
        };
        if (onEntitySaved) {
          await onEntitySaved(nextCms, {
            entityLabel: `release "${existing.title}"`,
            publishStatus: 'archived',
            refreshPublic: existing.publishStatus === 'published',
          });
        } else {
          onDraftSaved(nextCms);
        }
        setDraftForm(remaining[0] ? cloneRelease(remaining[0]) : null);
        setSelectedId(remaining[0]?.id ?? null);
      } else {
        setDraftForm(cms.releases[0] ? cloneRelease(cms.releases[0]) : null);
        setSelectedId(cms.releases[0]?.id ?? null);
      }
      setConfirmDelete(false);
      setIsNew(false);
      setNotice('Release removed from catalogue.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete release.');
    } finally {
      setDeleting(false);
    }
  };

  const availableFeaturedSuggestions = useMemo(() => {
    if (!draftForm) return [];
    const primaryLower = draftForm.artistName.trim().toLowerCase();
    const chosenLower = new Set(
      (draftForm.featuredArtists ?? []).map((n) => n.trim().toLowerCase())
    );
    return cms.artists.filter((a) => {
      const n = a.name.trim().toLowerCase();
      return n !== primaryLower && !chosenLower.has(n);
    });
  }, [cms.artists, draftForm]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[#F5F5F5]">
            Releases
          </h1>
          <p className="mt-1.5 text-sm text-[#888888]">
            Manage singles, EPs, albums, artwork, featured artists, and tracklists.
          </p>
        </div>

        <button
          type="button"
          onClick={handleStartNew}
          className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-lg bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New Release</span>
        </button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Filter releases by visibility" className="flex flex-wrap gap-1.5">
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

        <div className="relative sm:w-64">
          <label htmlFor="releases-admin-search" className="sr-only">
            Search releases
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#666666]"
            aria-hidden="true"
          />
          <input
            id="releases-admin-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search releases..."
            className="h-10 w-full rounded-lg border border-[#242424] bg-[#0D0D0D] pl-9 pr-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
          />
        </div>
      </div>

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

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-12">
        <div className="xl:col-span-4 space-y-2">
          {filteredReleases.length === 0 ? (
            <div className="rounded-xl border border-[#202020] bg-[#0D0D0D] p-8 text-center">
              <p className="text-sm text-[#BBBBBB]">No releases found.</p>
              <button
                type="button"
                onClick={handleStartNew}
                className="mt-4 rounded-lg border border-[#2E2E2E] px-4 py-2 font-mono text-[11px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
              >
                Add First Release
              </button>
            </div>
          ) : (
            filteredReleases.map((rel) => {
              const active = rel.id === selectedId && !isNew;
              const status = rel.publishStatus ?? 'draft';
              return (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => selectRelease(rel)}
                  className={`w-full rounded-xl border p-4 text-left transition-colors ${
                    active
                      ? 'border-[#F5F5F5] bg-[#131313]'
                      : 'border-[#202020] bg-[#0C0C0C] hover:border-[#383838]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-[#777777] uppercase">
                      {rel.catalogNumber} · {rel.releaseType}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase shrink-0 ${STATUS_BADGE_CLASSES[status]}`}
                    >
                      {status}
                    </span>
                  </div>
                  <p className="mt-2 font-display text-base font-medium text-[#F5F5F5] truncate">
                    {rel.title}
                  </p>
                  <p className="mt-0.5 text-xs text-[#888888] truncate">
                    {rel.artistName}
                    {rel.featuredArtists && rel.featuredArtists.length > 0
                      ? ` feat. ${rel.featuredArtists.join(', ')}`
                      : ''}
                    {' · '}
                    {rel.tracks.length} {rel.tracks.length === 1 ? 'track' : 'tracks'}
                  </p>
                </button>
              );
            })
          )}
        </div>

        <div className="xl:col-span-8">
          {draftForm ? (
            <form
              onSubmit={handleSaveRelease}
              className="space-y-6 rounded-xl border border-[#222222] bg-[#0D0D0D] p-6 sm:p-7"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E1E1E] pb-5">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
                      {draftForm.title || (isNew ? 'New Release' : 'Edit Release')}
                    </h2>
                    {!isNew ? (
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase ${STATUS_BADGE_CLASSES[draftForm.publishStatus ?? 'draft']}`}
                      >
                        {draftForm.publishStatus ?? 'draft'}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-[#777777]">
                    {isNew ? 'Add release details to publish live.' : 'Update release details below.'}
                  </p>
                </div>

                {canManageLifecycle && !isNew ? (
                  confirmDelete ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDeleteRelease()}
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
                    htmlFor="rel-title"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Release Title *
                  </label>
                  <input
                    id="rel-title"
                    type="text"
                    required
                    value={draftForm.title}
                    onChange={(e) => setDraftForm({ ...draftForm, title: e.target.value })}
                    placeholder="Title"
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="rel-catalog"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Catalog No. *
                  </label>
                  <input
                    id="rel-catalog"
                    type="text"
                    required
                    value={draftForm.catalogNumber}
                    onChange={(e) => setDraftForm({ ...draftForm, catalogNumber: e.target.value })}
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 font-mono text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="rel-artist-name"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Primary Artist *
                  </label>
                  <input
                    id="rel-artist-name"
                    type="text"
                    required
                    list="cms-artists-datalist"
                    value={draftForm.artistName}
                    onChange={(e) => {
                      const name = e.target.value;
                      setDraftForm({
                        ...draftForm,
                        artistName: name,
                        artistSlug: resolveReleaseArtistSlug(name, cms.artists),
                      });
                    }}
                    placeholder="Select or type artist"
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  <datalist id="cms-artists-datalist">
                    {cms.artists.map((a) => (
                      <option key={a.id} value={a.name} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label
                    htmlFor="rel-type"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Format
                  </label>
                  <select
                    id="rel-type"
                    value={draftForm.releaseType}
                    onChange={(e) =>
                      setDraftForm({ ...draftForm, releaseType: e.target.value as ReleaseType })
                    }
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  >
                    {RELEASE_TYPES.map((t) => (
                      <option key={t} value={t} className="bg-[#0A0A0A]">
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="rel-date"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Release Date *
                  </label>
                  <input
                    id="rel-date"
                    type="text"
                    required
                    value={draftForm.releaseDate}
                    onChange={(e) => setDraftForm({ ...draftForm, releaseDate: e.target.value })}
                    placeholder="2026-12-01"
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 font-mono text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>
              </div>

              {/* Featured Artists */}
              <div className="space-y-3 rounded-xl border border-[#1E1E1E] bg-[#0A0A0A] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="rel-featured-artist"
                    className="font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Featured Artists (Optional)
                  </label>
                  <span className="text-[11px] text-[#666666]">
                    {(draftForm.featuredArtists ?? []).length} added
                  </span>
                </div>

                {(draftForm.featuredArtists ?? []).length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {(draftForm.featuredArtists ?? []).map((name) => (
                      <span
                        key={name}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#2E2E2E] bg-[#141414] px-2.5 py-1 text-xs text-[#F5F5F5]"
                      >
                        <span>{name}</span>
                        <button
                          type="button"
                          aria-label={`Remove featured artist ${name}`}
                          onClick={() => handleRemoveFeaturedArtist(name)}
                          className="text-[#888888] hover:text-[#F5F5F5]"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}

                <div className="flex gap-2">
                  <input
                    id="rel-featured-artist"
                    type="text"
                    list="cms-featured-artists-datalist"
                    value={featuredInput}
                    onChange={(e) => setFeaturedInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddFeaturedArtist();
                      }
                    }}
                    placeholder="Add collaborating or featured artist..."
                    className="h-9 flex-1 rounded-lg border border-[#262626] bg-[#0D0D0D] px-3 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                  />
                  <datalist id="cms-featured-artists-datalist">
                    {availableFeaturedSuggestions.map((a) => (
                      <option key={a.id} value={a.name} />
                    ))}
                  </datalist>
                  <button
                    type="button"
                    onClick={() => handleAddFeaturedArtist()}
                    className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-[#2E2E2E] px-3.5 font-mono text-[10px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>Add</span>
                  </button>
                </div>

                {availableFeaturedSuggestions.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {availableFeaturedSuggestions.slice(0, 6).map((artist) => (
                      <button
                        key={artist.id}
                        type="button"
                        onClick={() => handleAddFeaturedArtist(artist.name)}
                        className="rounded-md border border-[#222222] bg-[#0F0F0F] px-2.5 py-1 text-[11px] text-[#888888] transition-colors hover:border-[#444444] hover:text-[#F5F5F5]"
                      >
                        + {artist.name}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <CmsImageField
                label="Cover Artwork (1:1)"
                description="Square artwork shown on Music cards and release details."
                mediaId={draftForm.coverMediaId}
                imageUrl={draftForm.coverImage}
                aspectClass="aspect-square"
                category="Release artwork"
                associatedEntityType="release"
                associatedEntityId={draftForm.id}
                mediaItems={mediaItems}
                getToken={getToken}
                actor={actor}
                onLibraryChanged={onLibraryChanged}
                onAssign={async (media) => {
                  setDraftForm((prev) =>
                    prev ? { ...prev, coverMediaId: media.id, coverImage: media.url } : prev
                  );
                }}
                onRemove={async () => {
                  setDraftForm((prev) =>
                    prev ? { ...prev, coverMediaId: undefined, coverImage: undefined } : prev
                  );
                }}
              />

              {/* Tracklist */}
              <div className="space-y-3 border-t border-[#1E1E1E] pt-5">
                <div className="flex items-center justify-between">
                  <p className="font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase">
                    Tracklist ({draftForm.tracks.length})
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftForm({
                        ...draftForm,
                        tracks: [
                          ...draftForm.tracks,
                          {
                            number: String(draftForm.tracks.length + 1).padStart(2, '0'),
                            title: '',
                            duration: '03:00',
                          },
                        ],
                      })
                    }
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2C2C2C] px-3 py-1 font-mono text-[10px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>Add Track</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {draftForm.tracks.map((track, idx) => (
                    <div
                      key={`${idx}-${track.number}`}
                      className="grid grid-cols-12 items-center gap-2 rounded-lg border border-[#1E1E1E] bg-[#0A0A0A] p-2.5"
                    >
                      <input
                        type="text"
                        aria-label={`Track ${idx + 1} number`}
                        value={track.number}
                        onChange={(e) => handleTrackChange(idx, { number: e.target.value })}
                        className="col-span-2 h-9 rounded-md border border-[#262626] bg-[#0D0D0D] px-2 font-mono text-xs text-[#F5F5F5]"
                      />
                      <input
                        type="text"
                        aria-label={`Track ${idx + 1} title`}
                        value={track.title}
                        placeholder="Track title"
                        onChange={(e) => handleTrackChange(idx, { title: e.target.value })}
                        className="col-span-5 h-9 rounded-md border border-[#262626] bg-[#0D0D0D] px-2.5 text-xs text-[#F5F5F5] sm:col-span-6"
                      />
                      <input
                        type="text"
                        aria-label={`Track ${idx + 1} duration`}
                        value={track.duration}
                        placeholder="03:15"
                        onChange={(e) => handleTrackChange(idx, { duration: e.target.value })}
                        className="col-span-2 h-9 rounded-md border border-[#262626] bg-[#0D0D0D] px-2 font-mono text-xs text-[#F5F5F5]"
                      />
                      <div className="col-span-3 flex items-center justify-end gap-1 sm:col-span-2">
                        <button
                          type="button"
                          aria-label={`Move track ${idx + 1} up`}
                          disabled={idx === 0}
                          onClick={() => handleMoveTrack(idx, -1)}
                          className="inline-flex h-8 w-7 items-center justify-center rounded-md border border-[#262626] text-[#999999] hover:text-[#F5F5F5] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move track ${idx + 1} down`}
                          disabled={idx === draftForm.tracks.length - 1}
                          onClick={() => handleMoveTrack(idx, 1)}
                          className="inline-flex h-8 w-7 items-center justify-center rounded-md border border-[#262626] text-[#999999] hover:text-[#F5F5F5] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove track ${idx + 1}`}
                          disabled={draftForm.tracks.length <= 1}
                          onClick={() =>
                            setDraftForm({
                              ...draftForm,
                              tracks: draftForm.tracks.filter((_, i) => i !== idx),
                            })
                          }
                          className="inline-flex h-8 w-7 items-center justify-center rounded-md border border-[#262626] text-[#777777] hover:text-[#F5F5F5] disabled:opacity-30"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 border-t border-[#1E1E1E] pt-5 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="rel-streaming-url"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Streaming URL
                  </label>
                  <input
                    id="rel-streaming-url"
                    type="url"
                    value={draftForm.streamingUrl}
                    onChange={(e) => setDraftForm({ ...draftForm, streamingUrl: e.target.value })}
                    placeholder="https://open.spotify.com/..."
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="rel-streaming-label"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Link Label
                  </label>
                  <input
                    id="rel-streaming-label"
                    type="text"
                    value={draftForm.streamingLabel}
                    onChange={(e) => setDraftForm({ ...draftForm, streamingLabel: e.target.value })}
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="rel-notes"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Description
                  </label>
                  <textarea
                    id="rel-notes"
                    rows={3}
                    value={draftForm.notes}
                    onChange={(e) => setDraftForm({ ...draftForm, notes: e.target.value })}
                    placeholder="Brief release note..."
                    className="mt-1.5 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] p-3 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="rel-credits"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Credits
                  </label>
                  <textarea
                    id="rel-credits"
                    rows={3}
                    value={draftForm.credits ?? ''}
                    onChange={(e) => setDraftForm({ ...draftForm, credits: e.target.value })}
                    placeholder="Produced by..., Mixed & Mastered at..."
                    className="mt-1.5 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] p-3 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>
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
              <p className="font-display text-base text-[#F5F5F5]">Select a release or add a new one.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
