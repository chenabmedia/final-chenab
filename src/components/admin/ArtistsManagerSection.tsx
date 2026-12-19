import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { deleteCmsEntityRecord, saveCmsEntityRecord } from '../../lib/adminApi';
import { getEntityPublishActionConfig, upsertEntityInCmsState } from '../../lib/cmsPublishing';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import type { CmsArtist, CmsState, MediaItem, PublishStatus } from '../../types/media';
import { CmsImageField } from './CmsImageField';

interface ArtistsManagerSectionProps {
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

const PUBLISH_STATUSES: PublishStatus[] = ['draft', 'published', 'archived'];

function createEmptyArtist(): CmsArtist {
  return {
    id: `art-${Date.now().toString(36)}`,
    slug: '',
    name: '',
    discipline: '',
    origin: 'Chenab Valley, J&K',
    bio: '',
    portraitImage: '',
    portraitMediaId: '',
    portraitPlate: 'studio-01',
    socialLinks: {},
    publishStatus: 'draft',
  };
}

export function ArtistsManagerSection({
  getToken,
  actor,
  cms,
  mediaItems,
  onDraftSaved,
  onEntitySaved,
  onLibraryChanged,
}: ArtistsManagerSectionProps) {
  const canManageLifecycle = actor.role === 'super_admin' || actor.role === 'admin';
  const [statusFilter, setStatusFilter] = useState<'all' | PublishStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(cms.artists[0]?.id ?? null);
  const [draftForm, setDraftForm] = useState<CmsArtist | null>(cms.artists[0] ?? null);
  const [isNew, setIsNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!draftForm && !isNew && cms.artists.length > 0) {
      const first = cms.artists[0];
      setSelectedId(first.id);
      setDraftForm({
        ...first,
        socialLinks: { ...(first.socialLinks ?? {}) },
      });
    }
  }, [cms.artists, draftForm, isNew]);

  const filteredArtists = useMemo(() => {
    return cms.artists.filter((a) => {
      const st = a.publishStatus ?? 'draft';
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          a.name.toLowerCase().includes(q) ||
          a.discipline.toLowerCase().includes(q) ||
          a.origin.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [cms.artists, statusFilter, search]);

  const linkedReleases = useMemo(() => {
    if (!draftForm) return [];
    return cms.releases.filter(
      (r) =>
        r.artistSlug === draftForm.slug ||
        r.artistName.toLowerCase() === draftForm.name.trim().toLowerCase()
    );
  }, [cms.releases, draftForm]);

  const selectArtist = (artist: CmsArtist) => {
    setSelectedId(artist.id);
    setDraftForm({
      ...artist,
      socialLinks: { ...(artist.socialLinks ?? {}) },
    });
    setIsNew(false);
    setConfirmDelete(false);
    setNotice(null);
    setError(null);
  };

  const handleStartNew = () => {
    const fresh = createEmptyArtist();
    setSelectedId(fresh.id);
    setDraftForm(fresh);
    setIsNew(true);
    setConfirmDelete(false);
    setNotice(null);
    setError(null);
  };

  const actionConfig = getEntityPublishActionConfig({
    entityKind: 'artist',
    selectedStatus: draftForm?.publishStatus,
    canManageLifecycle,
  });

  const handleSaveArtist = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draftForm) return;
    if (!draftForm.name.trim() || !draftForm.discipline.trim() || !draftForm.bio.trim()) {
      setError('Artist name, discipline, and biography are required.');
      return;
    }

    const rawSlug =
      draftForm.slug.trim() ||
      draftForm.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
    const cleanSlug = rawSlug || draftForm.id;

    const socialLinks: CmsArtist['socialLinks'] = {};
    if (draftForm.socialLinks.instagram?.trim()) {
      socialLinks.instagram = draftForm.socialLinks.instagram.trim();
    }
    if (draftForm.socialLinks.spotify?.trim()) {
      socialLinks.spotify = draftForm.socialLinks.spotify.trim();
    }
    if (draftForm.socialLinks.youtube?.trim()) {
      socialLinks.youtube = draftForm.socialLinks.youtube.trim();
    }

    const existingIndex = cms.artists.findIndex((a) => a.id === draftForm.id);
    const previousArtist = existingIndex >= 0 ? cms.artists[existingIndex] : undefined;
    const sortOrder =
      existingIndex >= 0
        ? (previousArtist?.sortOrder ?? existingIndex)
        : cms.artists.length;

    const normalizedArtist: CmsArtist = {
      ...draftForm,
      slug: cleanSlug,
      name: draftForm.name.trim(),
      discipline: draftForm.discipline.trim(),
      origin: draftForm.origin.trim() || 'Jammu & Kashmir',
      bio: draftForm.bio.trim(),
      socialLinks,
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
        entityType: 'artists',
        entity: normalizedArtist,
        sortOrder,
        mode: actionConfig.mode,
      });

      const persistedArtist: CmsArtist = {
        ...normalizedArtist,
        publishStatus: saved.publishStatus,
      };
      const nextCms = upsertEntityInCmsState(cms, 'artists', persistedArtist, actor.email);
      const refreshPublic =
        actionConfig.mode === 'publish' ||
        previousArtist?.publishStatus === 'published' ||
        saved.publishStatus === 'published';

      if (onEntitySaved) {
        onEntitySaved(nextCms, {
          entityLabel: `artist "${persistedArtist.name}"`,
          publishStatus: saved.publishStatus,
          refreshPublic,
        });
      } else {
        onDraftSaved(nextCms);
      }

      setIsNew(false);
      setDraftForm(persistedArtist);
      setNotice(
        saved.publishStatus === 'published'
          ? `Published "${persistedArtist.name}" live.`
          : saved.publishStatus === 'archived'
            ? `Archived "${persistedArtist.name}".`
            : `Saved "${persistedArtist.name}" to Firestore draft.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save artist.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteArtist = async () => {
    if (!draftForm || !canManageLifecycle) return;
    setDeleting(true);
    setError(null);
    try {
      const existing = cms.artists.find((a) => a.id === draftForm.id);
      if (existing) {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        await deleteCmsEntityRecord(token, actor, 'artists', draftForm.id);
        const remaining = cms.artists.filter((a) => a.id !== draftForm.id);
        const nextCms: CmsState = {
          ...cms,
          artists: remaining,
          updatedBy: actor.email,
          updatedAt: new Date().toISOString(),
        };
        if (onEntitySaved) {
          onEntitySaved(nextCms, {
            entityLabel: `artist "${existing.name}"`,
            publishStatus: 'archived',
            refreshPublic: existing.publishStatus === 'published',
          });
        } else {
          onDraftSaved(nextCms);
        }
        setDraftForm(remaining[0] ?? null);
        setSelectedId(remaining[0]?.id ?? null);
      } else {
        setDraftForm(cms.artists[0] ?? null);
        setSelectedId(cms.artists[0]?.id ?? null);
      }
      setConfirmDelete(false);
      setIsNew(false);
      setNotice('Artist profile removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete artist.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#222222] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
            Roster · Firestore artists
          </p>
          <h1 className="mt-2 font-display text-3xl font-medium text-[#F5F5F5]">
            Artist Management
          </h1>
          <p className="mt-2 text-sm text-[#999999]">
            Add and maintain artist profiles, biographies, portraits, social links, and visibility.
          </p>
        </div>

        <button
          type="button"
          onClick={handleStartNew}
          className="inline-flex min-h-[42px] shrink-0 items-center gap-2 bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New Artist</span>
        </button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Filter artists by publish status" className="flex flex-wrap gap-1.5">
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

        <div className="relative sm:w-64">
          <label htmlFor="artists-admin-search" className="sr-only">
            Search artists
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777777]"
            aria-hidden="true"
          />
          <input
            id="artists-admin-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search artist name..."
            className="h-10 w-full border border-[#262626] bg-[#0D0D0D] pl-9 pr-3 text-xs text-[#F5F5F5] placeholder:text-[#666666] focus:border-[#F5F5F5] focus:outline-none"
          />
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

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-12">
        <div className="xl:col-span-4 space-y-2">
          {filteredArtists.length === 0 ? (
            <div className="border border-[#222222] bg-[#0D0D0D] p-8 text-center">
              <p className="text-sm text-[#CCCCCC]">No artists match this filter.</p>
              <button
                type="button"
                onClick={handleStartNew}
                className="mt-4 border border-[#2E2E2E] px-4 py-2 font-mono text-[11px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
              >
                Create First Artist
              </button>
            </div>
          ) : (
            filteredArtists.map((artist) => {
              const active = artist.id === selectedId && !isNew;
              return (
                <button
                  key={artist.id}
                  type="button"
                  onClick={() => selectArtist(artist)}
                  className={`w-full border p-4 text-left transition-colors ${
                    active
                      ? 'border-[#F5F5F5] bg-[#141414]'
                      : 'border-[#222222] bg-[#0D0D0D] hover:border-[#444444]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase">
                    <span className="text-[#888888]">{artist.origin}</span>
                    <span className="border border-[#2A2A2A] px-2 py-0.5 text-[#CCCCCC]">
                      {artist.publishStatus ?? 'draft'}
                    </span>
                  </div>
                  <p className="mt-1.5 font-display text-base font-medium text-[#F5F5F5] truncate">
                    {artist.name}
                  </p>
                  <p className="mt-0.5 text-xs text-[#888888] truncate">{artist.discipline}</p>
                </button>
              );
            })
          )}
        </div>

        <div className="xl:col-span-8">
          {draftForm ? (
            <form
              onSubmit={handleSaveArtist}
              className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#202020] pb-4">
                <div>
                  <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
                    {isNew ? 'Creating New Artist' : `Editing · ${draftForm.id}`}
                  </p>
                  <h2 className="mt-1 font-display text-xl font-medium text-[#F5F5F5]">
                    {draftForm.name || 'Untitled Artist'}
                  </h2>
                </div>

                {canManageLifecycle && !isNew ? (
                  confirmDelete ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDeleteArtist()}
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

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="art-name"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                  >
                    Artist Name *
                  </label>
                  <input
                    id="art-name"
                    type="text"
                    required
                    value={draftForm.name}
                    onChange={(e) => setDraftForm({ ...draftForm, name: e.target.value })}
                    className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="art-slug"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                  >
                    URL Slug
                  </label>
                  <input
                    id="art-slug"
                    type="text"
                    value={draftForm.slug}
                    onChange={(e) => setDraftForm({ ...draftForm, slug: e.target.value })}
                    placeholder="auto-generated-from-name"
                    className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="art-discipline"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                  >
                    Discipline *
                  </label>
                  <input
                    id="art-discipline"
                    type="text"
                    required
                    value={draftForm.discipline}
                    onChange={(e) => setDraftForm({ ...draftForm, discipline: e.target.value })}
                    placeholder="Producer / Vocalist"
                    className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="art-origin"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                  >
                    Origin *
                  </label>
                  <input
                    id="art-origin"
                    type="text"
                    required
                    value={draftForm.origin}
                    onChange={(e) => setDraftForm({ ...draftForm, origin: e.target.value })}
                    className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="art-bio"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Biography *
                </label>
                <textarea
                  id="art-bio"
                  required
                  rows={4}
                  value={draftForm.bio}
                  onChange={(e) => setDraftForm({ ...draftForm, bio: e.target.value })}
                  className="mt-1.5 w-full border border-[#2A2A2A] bg-[#0A0A0A] p-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <CmsImageField
                label="Artist Studio Portrait (1:1)"
                description="Square portrait shown on / and /artists."
                mediaId={draftForm.portraitMediaId}
                imageUrl={draftForm.portraitImage}
                aspectClass="aspect-square"
                category="Artist photographs"
                associatedEntityType="artist"
                associatedEntityId={draftForm.id}
                mediaItems={mediaItems}
                getToken={getToken}
                actor={actor}
                onLibraryChanged={onLibraryChanged}
                onAssign={async (media) => {
                  setDraftForm((prev) =>
                    prev ? { ...prev, portraitMediaId: media.id, portraitImage: media.url } : prev
                  );
                }}
                onRemove={async () => {
                  setDraftForm((prev) =>
                    prev ? { ...prev, portraitMediaId: undefined, portraitImage: undefined } : prev
                  );
                }}
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="art-ig"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                  >
                    Instagram (https://)
                  </label>
                  <input
                    id="art-ig"
                    type="url"
                    value={draftForm.socialLinks.instagram ?? ''}
                    onChange={(e) =>
                      setDraftForm({
                        ...draftForm,
                        socialLinks: { ...draftForm.socialLinks, instagram: e.target.value },
                      })
                    }
                    className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="art-spotify"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                  >
                    Spotify (https://)
                  </label>
                  <input
                    id="art-spotify"
                    type="url"
                    value={draftForm.socialLinks.spotify ?? ''}
                    onChange={(e) =>
                      setDraftForm({
                        ...draftForm,
                        socialLinks: { ...draftForm.socialLinks, spotify: e.target.value },
                      })
                    }
                    className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="art-youtube"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                  >
                    YouTube (https://)
                  </label>
                  <input
                    id="art-youtube"
                    type="url"
                    value={draftForm.socialLinks.youtube ?? ''}
                    onChange={(e) =>
                      setDraftForm({
                        ...draftForm,
                        socialLinks: { ...draftForm.socialLinks, youtube: e.target.value },
                      })
                    }
                    className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-[#202020] pt-4">
                <div>
                  <label
                    htmlFor="art-status"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                  >
                    Publish Status
                  </label>
                  <select
                    id="art-status"
                    disabled={!canManageLifecycle}
                    value={draftForm.publishStatus ?? 'draft'}
                    onChange={(e) =>
                      setDraftForm({
                        ...draftForm,
                        publishStatus: e.target.value as PublishStatus,
                      })
                    }
                    className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs uppercase text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none disabled:opacity-50"
                  >
                    {PUBLISH_STATUSES.map((s) => (
                      <option key={s} value={s} className="bg-[#0A0A0A]">
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <p className="font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase">
                    Linked Catalog Releases ({linkedReleases.length})
                  </p>
                  <p className="mt-2 font-mono text-[11px] text-[#888888]">
                    {linkedReleases.length > 0
                      ? linkedReleases.map((r) => `${r.catalogNumber} ${r.title}`).join(' · ')
                      : 'No catalog releases linked to this artist slug yet.'}
                  </p>
                </div>
              </div>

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
              <p className="font-display text-base text-[#F5F5F5]">Select an artist or create one.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
