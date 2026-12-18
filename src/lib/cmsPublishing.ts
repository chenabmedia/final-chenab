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
 * for Artist, Release, and Event forms based on selected publishStatus and RBAC.
 */
export function getEntityPublishActionConfig(params: {
  entityKind: CmsEntityKind;
  selectedStatus?: PublishStatus;
  canManageLifecycle: boolean;
}): EntityPublishActionConfig {
  const status: PublishStatus = params.selectedStatus ?? 'draft';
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
      idleLabel: 'Save to Draft',
      savingLabel: 'Saving Draft...',
      helperText:
        'Saves to Firestore draft. Admin or Super Admin role is required to publish live.',
    };
  }

  if (status === 'published') {
    return {
      mode: 'publish',
      effectiveRequestedStatus: 'published',
      idleLabel: `Publish ${entityTitle}`,
      savingLabel: 'Publishing...',
      helperText: `Publishes this ${entityTitle.toLowerCase()} live to the public CHENAB catalogue.`,
    };
  }

  if (status === 'archived') {
    return {
      mode: 'draft',
      effectiveRequestedStatus: 'archived',
      idleLabel: 'Save as Archived',
      savingLabel: 'Archiving...',
      helperText: `Archives this ${entityTitle.toLowerCase()} (kept out of public pages).`,
    };
  }

  return {
    mode: 'draft',
    effectiveRequestedStatus: 'draft',
    idleLabel: 'Save to Draft',
    savingLabel: 'Saving Draft...',
    helperText: `Saves privately to Drafts (hidden from the public website).`,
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
