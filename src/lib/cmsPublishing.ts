import type {
  CmsArtist,
  CmsEvent,
  CmsRelease,
  CmsState,
  PublishStatus,
} from '../types/media';

export type CmsEntityKind = 'artist' | 'release' | 'event';

export interface EntityPublishActionConfig {
  mode: 'draft' | 'publish';
  effectiveRequestedStatus: PublishStatus;
  idleLabel: string;
  savingLabel: string;
  helperText: string;
}

/**
 * Computes the exact submit mode, requested status, and button/helper copy
 * for Artist, Release, and Event forms following the simplified CHENAB CMS workflow:
 * - New items: "Publish" (published)
 * - Existing published items: "Save Changes" (published)
 * - Existing draft/archived items: "Save Changes" (preserves draft/archived status)
 */
export function getEntityPublishActionConfig(params: {
  entityKind: CmsEntityKind;
  selectedStatus?: PublishStatus;
  isNew: boolean;
  canManageLifecycle: boolean;
}): EntityPublishActionConfig {
  const currentStatus: PublishStatus = params.selectedStatus ?? 'draft';
  const entityTitle =
    params.entityKind === 'artist'
      ? 'Artist'
      : params.entityKind === 'release'
        ? 'Release'
        : 'Event';

  if (!params.canManageLifecycle) {
    return {
      mode: 'draft',
      effectiveRequestedStatus: 'draft',
      idleLabel: 'Save Changes',
      savingLabel: 'Saving...',
      helperText: 'Saves updates locally. Admin or Super Admin role is required to publish live.',
    };
  }

  if (params.isNew) {
    return {
      mode: 'publish',
      effectiveRequestedStatus: 'published',
      idleLabel: 'Publish',
      savingLabel: 'Publishing...',
      helperText: `Publishes this new ${entityTitle.toLowerCase()} live to the CHENAB catalogue.`,
    };
  }

  if (currentStatus === 'published') {
    return {
      mode: 'publish',
      effectiveRequestedStatus: 'published',
      idleLabel: 'Save Changes',
      savingLabel: 'Saving Changes...',
      helperText: `Updates this published ${entityTitle.toLowerCase()} live on the public website.`,
    };
  }

  if (currentStatus === 'archived') {
    return {
      mode: 'draft',
      effectiveRequestedStatus: 'archived',
      idleLabel: 'Save Changes',
      savingLabel: 'Saving Changes...',
      helperText: `Updates this archived ${entityTitle.toLowerCase()} (remains kept out of public pages).`,
    };
  }

  return {
    mode: 'draft',
    effectiveRequestedStatus: 'draft',
    idleLabel: 'Save Changes',
    savingLabel: 'Saving Changes...',
    helperText: `Updates this draft ${entityTitle.toLowerCase()} (remains private).`,
  };
}

export function upsertEntityInCmsState<K extends 'artists' | 'releases' | 'events'>(
  cms: CmsState,
  collectionKey: K,
  entity: K extends 'artists' ? CmsArtist : K extends 'releases' ? CmsRelease : CmsEvent,
  actorEmail: string
): CmsState {
  const list = cms[collectionKey] as Array<{ id: string }>;
  const exists = list.some((item) => item.id === entity.id);
  const nextList = exists
    ? list.map((item) => (item.id === entity.id ? entity : item))
    : [...list, entity];

  return {
    ...cms,
    [collectionKey]: nextList,
    updatedBy: actorEmail,
    updatedAt: new Date().toISOString(),
  };
}

export function slugifyEntityLabel(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function resolveReleaseArtistSlug(
  artistName: string,
  artists: Array<Pick<CmsArtist, 'name' | 'slug'>>
): string {
  const normalized = artistName.trim().toLowerCase();
  if (!normalized) return '';
  const match = artists.find((a) => a.name.trim().toLowerCase() === normalized);
  if (match?.slug?.trim()) return match.slug.trim();
  return slugifyEntityLabel(artistName);
}

export function resolveFeaturedArtistEntry(
  rawName: string,
  artists: Array<Pick<CmsArtist, 'name' | 'slug'>>
): { name: string; slug: string } | null {
  const trimmed = rawName.trim();
  if (!trimmed) return null;
  const normalized = trimmed.toLowerCase();
  const match = artists.find(
    (a) => a.name.trim().toLowerCase() === normalized || a.slug.trim().toLowerCase() === normalized
  );
  if (match) {
    return {
      name: match.name.trim(),
      slug: match.slug.trim() || slugifyEntityLabel(match.name),
    };
  }
  return {
    name: trimmed,
    slug: slugifyEntityLabel(trimmed),
  };
}
