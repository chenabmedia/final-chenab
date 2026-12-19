import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { deleteCmsEntityRecord, saveCmsEntityRecord } from '../../lib/adminApi';
import {
  getEntityPublishActionConfig,
  slugifyEntityLabel,
  upsertEntityInCmsState,
} from '../../lib/cmsPublishing';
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
  ) => Promise<void> | void;
  onLibraryChanged: (nextItems: MediaItem[], refreshAll?: boolean) => void;
}

const PUBLISH_STATUSES: PublishStatus[] = ['draft', 'published', 'archived'];

const STATUS_BADGE_CLASSES: Record<PublishStatus, string> = {
  published: 'border-[#3D3D3D] bg-[#F5F5F5] text-[#0A0A0A]',
  draft: 'border-[#2E2E2E] bg-[#161616] text-[#CCCCCC]',
  archived: 'border-[#262626] bg-[#0F0F0F] text-[#777777]',
};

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
  const [draftForm, setDraftForm] = useState<CmsArtist | null>(
    cms.artists[0]
      ? {
          ...cms.artists[0],
          socialLinks: { ...(cms.artists[0].socialLinks ?? {}) },
        }
      : null
  );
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
    const targetName = draftForm.name.trim().toLowerCase();
    return cms.releases.filter(
      (r) =>
        (draftForm.slug && r.artistSlug === draftForm.slug) ||
        (targetName && r.artistName.toLowerCase() === targetName) ||
        (draftForm.slug && r.featuredArtistSlugs?.includes(draftForm.slug)) ||
        (targetName &&
          r.featuredArtists?.some((name) => name.trim().toLowerCase() === targetName))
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
    isNew,
    canManageLifecycle,
  });

  const handleSaveArtist = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draftForm) return;
    if (!draftForm.name.trim() || !draftForm.discipline.trim() || !draftForm.bio.trim()) {
      setError('Artist name, discipline, and biography are required.');
      return;
    }

    const cleanSlug = draftForm.slug.trim()
      ? slugifyEntityLabel(draftForm.slug)
      : slugifyEntityLabel(draftForm.name) || draftForm.id;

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

      const returnedEntity = saved.entity as CmsArtist | undefined;
      const persistedArtist: CmsArtist = {
        ...normalizedArtist,
        ...(returnedEntity ?? {}),
        socialLinks: { ...(returnedEntity?.socialLinks ?? socialLinks) },
        publishStatus: saved.publishStatus,
      };
      const nextCms = upsertEntityInCmsState(cms, 'artists', persistedArtist, actor.email);
      const refreshPublic =
        actionConfig.mode === 'publish' ||
        previousArtist?.publishStatus === 'published' ||
        saved.publishStatus === 'published';

      if (onEntitySaved) {
        await onEntitySaved(nextCms, {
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
          ? isNew
            ? `Published "${persistedArtist.name}" live.`
            : `Saved changes to "${persistedArtist.name}".`
          : saved.publishStatus === 'archived'
            ? `Saved changes to archived artist "${persistedArtist.name}".`
            : `Saved changes to draft artist "${persistedArtist.name}".`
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
          await onEntitySaved(nextCms, {
            entityLabel: `artist "${existing.name}"`,
            publishStatus: 'archived',
            refreshPublic: existing.publishStatus === 'published',
          });
        } else {
          onDraftSaved(nextCms);
        }
        const nextSelected = remaining[0] ?? null;
        setDraftForm(
          nextSelected
            ? { ...nextSelected, socialLinks: { ...(nextSelected.socialLinks ?? {}) } }
            : null
        );
        setSelectedId(nextSelected?.id ?? null);
      } else {
        const first = cms.artists[0] ?? null;
        setDraftForm(
          first ? { ...first, socialLinks: { ...(first.socialLinks ?? {}) } } : null
        );
        setSelectedId(first?.id ?? null);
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
      <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[#F5F5F5]">
            Artists
          </h1>
          <p className="mt-1.5 text-sm text-[#888888]">
            Manage roster profiles, portraits, biographies, and social links.
          </p>
        </div>

        <button
          type="button"
          onClick={handleStartNew}
          className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-lg bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New Artist</span>
        </button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Filter artists by visibility" className="flex flex-wrap gap-1.5">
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
          <label htmlFor="artists-admin-search" className="sr-only">
            Search artists
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#666666]"
            aria-hidden="true"
          />
          <input
            id="artists-admin-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search artists..."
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
          {filteredArtists.length === 0 ? (
            <div className="rounded-xl border border-[#202020] bg-[#0D0D0D] p-8 text-center">
              <p className="text-sm text-[#BBBBBB]">No artists found.</p>
              <button
                type="button"
                onClick={handleStartNew}
                className="mt-4 rounded-lg border border-[#2E2E2E] px-4 py-2 font-mono text-[11px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
              >
                Add First Artist
              </button>
            </div>
          ) : (
            filteredArtists.map((artist) => {
              const active = artist.id === selectedId && !isNew;
              const status = artist.publishStatus ?? 'draft';
              return (
                <button
                  key={artist.id}
                  type="button"
                  onClick={() => selectArtist(artist)}
                  className={`w-full rounded-xl border p-4 text-left transition-colors ${
                    active
                      ? 'border-[#F5F5F5] bg-[#131313]'
                      : 'border-[#202020] bg-[#0C0C0C] hover:border-[#383838]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#777777] truncate">{artist.origin}</span>
                    <span
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase shrink-0 ${STATUS_BADGE_CLASSES[status]}`}
                    >
                      {status}
                    </span>
                  </div>
                  <p className="mt-2 font-display text-base font-medium text-[#F5F5F5] truncate">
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
              className="space-y-6 rounded-xl border border-[#222222] bg-[#0D0D0D] p-6 sm:p-7"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E1E1E] pb-5">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
                      {draftForm.name || (isNew ? 'New Artist' : 'Edit Artist')}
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
                    {isNew ? 'Fill in profile details to publish.' : 'Update profile details below.'}
                  </p>
                </div>

                {canManageLifecycle && !isNew ? (
                  confirmDelete ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDeleteArtist()}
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

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="art-name"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Artist Name *
                  </label>
                  <input
                    id="art-name"
                    type="text"
                    required
                    value={draftForm.name}
                    onChange={(e) => setDraftForm({ ...draftForm, name: e.target.value })}
                    placeholder="Artist or project name"
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-sm text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="art-discipline"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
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
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="art-origin"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Origin *
                  </label>
                  <input
                    id="art-origin"
                    type="text"
                    required
                    value={draftForm.origin}
                    onChange={(e) => setDraftForm({ ...draftForm, origin: e.target.value })}
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>
              </div>

              <CmsImageField
                label="Portrait Image (1:1)"
                description="Square portrait displayed on the roster."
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

              <div>
                <label
                  htmlFor="art-bio"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                >
                  Biography *
                </label>
                <textarea
                  id="art-bio"
                  required
                  rows={4}
                  value={draftForm.bio}
                  onChange={(e) => setDraftForm({ ...draftForm, bio: e.target.value })}
                  placeholder="Short editorial biography..."
                  className="mt-1.5 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] p-3.5 text-xs leading-relaxed text-[#F5F5F5] placeholder:text-[#555555] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div className="space-y-3 border-t border-[#1E1E1E] pt-5">
                <p className="font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase">
                  Social Links
                </p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="art-ig" className="block text-[11px] text-[#777777]">
                      Instagram
                    </label>
                    <input
                      id="art-ig"
                      type="url"
                      value={draftForm.socialLinks.instagram ?? ''}
                      placeholder="https://instagram.com/..."
                      onChange={(e) =>
                        setDraftForm({
                          ...draftForm,
                          socialLinks: { ...draftForm.socialLinks, instagram: e.target.value },
                        })
                      }
                      className="mt-1 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#525252] focus:border-[#F5F5F5] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="art-spotify" className="block text-[11px] text-[#777777]">
                      Spotify
                    </label>
                    <input
                      id="art-spotify"
                      type="url"
                      value={draftForm.socialLinks.spotify ?? ''}
                      placeholder="https://open.spotify.com/..."
                      onChange={(e) =>
                        setDraftForm({
                          ...draftForm,
                          socialLinks: { ...draftForm.socialLinks, spotify: e.target.value },
                        })
                      }
                      className="mt-1 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#525252] focus:border-[#F5F5F5] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="art-youtube" className="block text-[11px] text-[#777777]">
                      YouTube
                    </label>
                    <input
                      id="art-youtube"
                      type="url"
                      value={draftForm.socialLinks.youtube ?? ''}
                      placeholder="https://youtube.com/..."
                      onChange={(e) =>
                        setDraftForm({
                          ...draftForm,
                          socialLinks: { ...draftForm.socialLinks, youtube: e.target.value },
                        })
                      }
                      className="mt-1 h-10 w-full rounded-lg border border-[#282828] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#525252] focus:border-[#F5F5F5] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 border-t border-[#1E1E1E] pt-5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="art-slug"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase"
                  >
                    URL Slug (Optional)
                  </label>
                  <input
                    id="art-slug"
                    type="text"
                    value={draftForm.slug}
                    onChange={(e) => setDraftForm({ ...draftForm, slug: e.target.value })}
                    placeholder="auto-generated"
                    className="mt-1.5 h-9 w-full rounded-lg border border-[#242424] bg-[#0A0A0A] px-3 font-mono text-xs text-[#CCCCCC] placeholder:text-[#525252] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div>
                  <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
                    Linked Releases ({linkedReleases.length})
                  </p>
                  <p className="mt-2 text-xs text-[#777777]">
                    {linkedReleases.length > 0
                      ? linkedReleases.map((r) => `${r.catalogNumber} ${r.title}`).join(' · ')
                      : 'No linked releases yet.'}
                  </p>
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
              <p className="font-display text-base text-[#F5F5F5]">Select an artist or add a new one.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
