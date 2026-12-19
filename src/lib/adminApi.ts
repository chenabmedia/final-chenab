import type {
  AdminAccount,
  AdminAuthStatus,
  AdminRole,
  AssociatedEntityType,
  AuditLogEntry,
  CmsArtist,
  CmsEvent,
  CmsRelease,
  CmsState,
  CmsTicketedEvent,
  DemoReviewStatus,
  DemoSubmissionEntry,
  MediaCategory,
  MediaItem,
  MigrationDryRunReport,
  MigrationSummary,
  PaymentReconciliationStatus,
  PaymentTransactionRecord,
  PaymentTransactionStatus,
  PublishStatus,
  TicketOrderRecord,
  TicketOrderStatus,
} from '../types/media';
import {
  deleteCmsEntityClient,
  deleteMediaRecordClient,
  dryRunMigrationClient,
  fetchAdminWorkspaceClient,
  migrateRecordsNonDestructiveClient,
  saveCmsClient,
  saveCmsEntityClient,
  saveMediaItemsClient,
  saveSiteContentClient,
  saveTicketedShowClient,
  updateDemoSubmissionClient,
  updateMediaItemClient,
  updatePaymentTransactionClient,
  updateTicketOrderClient,
  type ClientAdminActor,
} from './firestoreClient';
import { ApiConfigurationError, resolveApiUrl } from './apiUrl';
import type { FilteredMigrationPlan } from './migrationFilter';

class BackendIamRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackendIamRequiredError';
  }
}

function canUsePreviewClientFallback(clientFallbackAllowed?: boolean): boolean {
  return Boolean(import.meta.env.DEV && clientFallbackAllowed === true);
}

const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504]);
const NON_RETRYABLE_503_CODES = new Set([
  'ADMIN_SDK_CREDENTIALS_INVALID',
  'ADMIN_SDK_IAM_REQUIRED',
  'ADMIN_SDK_SERVICE_ACCOUNT_ERROR',
  'IMAGEKIT_NOT_CONFIGURED',
]);
export const COLD_START_BACKOFF_MS = [1000, 2000, 3000, 4000, 4000, 4000] as const;

export function formatAdminNetworkError(url: string, error: unknown): Error {
  if (error instanceof ApiConfigurationError) {
    return error;
  }
  const host = (() => {
    try {
      return url.startsWith('http') ? new URL(url).origin : 'same-origin API';
    } catch {
      return 'configured backend API';
    }
  })();

  if (error instanceof TypeError) {
    return new Error(
      `Unable to reach CHENAB Admin API (${host}). If the Render backend is waking from a cold start, wait a few seconds and click Refresh; otherwise confirm CORS origin allowlisting and VITE_API_BASE_URL.`
    );
  }
  return error instanceof Error ? error : new Error(`Unable to reach CHENAB Admin API (${host}).`);
}

async function isNonRetryable503Response(response: Response): Promise<boolean> {
  if (response.status !== 503) return false;
  try {
    const payload = (await response.clone().json()) as { code?: unknown };
    return typeof payload?.code === 'string' && NON_RETRYABLE_503_CODES.has(payload.code);
  } catch {
    return false;
  }
}

export async function fetchWithTransientRetry(
  url: string,
  init: RequestInit,
  options: {
    retryOnTransient?: boolean;
    backoffMs?: readonly number[];
    fetchFn?: typeof fetch;
  } = {}
): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const allowTransientRetry = Boolean(
    options.retryOnTransient && (method === 'GET' || method === 'HEAD')
  );
  const schedule = allowTransientRetry ? (options.backoffMs ?? COLD_START_BACKOFF_MS) : [];
  const maxRetries = schedule.length;
  const fetchImpl = options.fetchFn ?? fetch;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetchImpl(url, init);
      if (attempt < maxRetries && TRANSIENT_HTTP_STATUSES.has(response.status)) {
        if (await isNonRetryable503Response(response)) {
          return response;
        }
        await new Promise((resolve) => setTimeout(resolve, schedule[attempt]));
        continue;
      }
      return response;
    } catch (error) {
      if (attempt < maxRetries && error instanceof TypeError) {
        await new Promise((resolve) => setTimeout(resolve, schedule[attempt]));
        continue;
      }
      throw formatAdminNetworkError(url, error);
    }
  }

  throw formatAdminNetworkError(url, new Error('Backend API request exhausted retries.'));
}

async function parseResponse<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
    code?: string;
    clientFallbackAllowed?: boolean;
  };
  if (!response.ok) {
    if (
      response.status === 503 &&
      data.code === 'ADMIN_SDK_IAM_REQUIRED' &&
      canUsePreviewClientFallback(data.clientFallbackAllowed)
    ) {
      throw new BackendIamRequiredError(data.error || 'Preview Admin SDK IAM unavailable');
    }
    if (response.status === 503 && !data.error) {
      throw new Error(
        'CHENAB Admin backend is temporarily unavailable or waking up from a cold start. Please retry in a few seconds.'
      );
    }
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

function authHeaders(token: string | null): HeadersInit {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchAdminBackendStatus(token: string | null): Promise<AdminAuthStatus> {
  const url = resolveApiUrl('/api/admin/auth/status');
  const response = await fetchWithTransientRetry(
    url,
    {
      headers: authHeaders(token),
      cache: 'no-store',
    },
    { retryOnTransient: true }
  );
  return parseResponse<AdminAuthStatus>(response);
}

export async function fetchAdminWorkspace(token: string): Promise<{
  draftCms: CmsState | null;
  publishedCms: CmsState | null;
  mediaItems: MediaItem[];
  demoSubmissions: DemoSubmissionEntry[];
  ticketOrders: TicketOrderRecord[];
  paymentTransactions: PaymentTransactionRecord[];
  admins: AdminAccount[];
  auditLogs: AuditLogEntry[];
  via: 'admin-sdk' | 'client-sdk';
}> {
  try {
    const url = resolveApiUrl('/api/admin/workspace');
    const response = await fetchWithTransientRetry(
      url,
      {
        headers: authHeaders(token),
        cache: 'no-store',
      },
      { retryOnTransient: true }
    );
    return await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      const workspace = await fetchAdminWorkspaceClient();
      return { ...workspace, via: 'client-sdk' };
    }
    throw error;
  }
}

export async function uploadMediaFiles(
  token: string,
  actor: ClientAdminActor,
  params: {
    files: File[];
    displayNames?: string[];
    category: MediaCategory;
    subfolder?: string;
    associatedEntityType?: AssociatedEntityType;
    associatedEntityId?: string;
  }
): Promise<MediaItem[]> {
  const formData = new FormData();
  for (const file of params.files) {
    formData.append('files', file);
  }
  formData.append('category', params.category);
  if (params.subfolder) formData.append('subfolder', params.subfolder);
  if (params.associatedEntityType) {
    formData.append('associatedEntityType', params.associatedEntityType);
  }
  if (params.associatedEntityId) {
    formData.append('associatedEntityId', params.associatedEntityId);
  }
  if (params.displayNames && params.displayNames.length > 0) {
    formData.append('displayNames', JSON.stringify(params.displayNames));
  }

  const response = await fetchWithTransientRetry(resolveApiUrl('/api/admin/media/upload'), {
    method: 'POST',
    headers: authHeaders(token),
    body: formData,
  });
  const payload = await parseResponse<{
    items: MediaItem[];
    firestoreSynced: boolean;
    clientFallbackAllowed?: boolean;
  }>(response);

  // Strictly preview-only fallback when Admin SDK lacks IAM in AI Studio sandbox
  if (!payload.firestoreSynced) {
    if (!canUsePreviewClientFallback(payload.clientFallbackAllowed)) {
      throw new Error('Backend failed to persist uploaded media metadata to Firestore.');
    }
    await saveMediaItemsClient(payload.items, actor);
  }

  return payload.items;
}

export async function replaceMediaFile(
  token: string,
  actor: ClientAdminActor,
  target: MediaItem,
  file: File,
  displayName?: string
): Promise<{ item: MediaItem }> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('category', target.category);
  formData.append('subfolder', target.folder.split('/').slice(3).join('-'));
  formData.append('associatedEntityType', target.associatedEntityType);
  formData.append('associatedEntityId', target.associatedEntityId);
  formData.append('displayName', displayName || target.displayName);

  const response = await fetchWithTransientRetry(
    resolveApiUrl(`/api/admin/media/${encodeURIComponent(target.id)}/replace`),
    {
      method: 'POST',
      headers: authHeaders(token),
      body: formData,
    }
  );
  const payload = await parseResponse<{
    item: MediaItem;
    firestoreSynced: boolean;
    clientFallbackAllowed?: boolean;
  }>(response);

  if (!payload.firestoreSynced) {
    if (!canUsePreviewClientFallback(payload.clientFallbackAllowed)) {
      throw new Error('Backend failed to persist replacement media metadata to Firestore.');
    }
    await updateMediaItemClient(
      payload.item,
      actor,
      `Replaced image file for media record ${target.id}`,
      true
    );
  }

  return { item: payload.item };
}

export async function updateMediaMetadata(
  token: string,
  actor: ClientAdminActor,
  updatedItem: MediaItem
): Promise<MediaItem> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl(`/api/admin/media/${encodeURIComponent(updatedItem.id)}`),
      {
        method: 'PATCH',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ item: updatedItem }),
      },
      { retryOnTransient: false }
    );
    const payload = await parseResponse<{ item: MediaItem }>(response);
    return payload.item;
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      await updateMediaItemClient(
        updatedItem,
        actor,
        `Updated metadata for "${updatedItem.displayName}" (${updatedItem.id})`,
        false
      );
      return updatedItem;
    }
    throw error;
  }
}

export async function deleteMediaRecord(
  token: string,
  actor: ClientAdminActor,
  target: MediaItem,
  deleteRemoteAsset = false
): Promise<{ ok: boolean; deletedId: string; remoteAssetDeleted: boolean }> {
  const params = new URLSearchParams();
  if (deleteRemoteAsset) params.set('deleteRemoteAsset', 'true');
  const qs = params.toString();

  const response = await fetchWithTransientRetry(
    resolveApiUrl(`/api/admin/media/${encodeURIComponent(target.id)}${qs ? `?${qs}` : ''}`),
    {
      method: 'DELETE',
      headers: authHeaders(token),
    },
    { retryOnTransient: false }
  );
  const payload = await parseResponse<{
    ok: boolean;
    deletedId: string;
    remoteAssetDeleted: boolean;
    firestoreSynced: boolean;
    clientFallbackAllowed?: boolean;
  }>(response);

  if (!payload.firestoreSynced) {
    if (!canUsePreviewClientFallback(payload.clientFallbackAllowed)) {
      throw new Error('Backend failed to delete media metadata from Firestore.');
    }
    await deleteMediaRecordClient(target.id, payload.remoteAssetDeleted, actor);
  }

  return payload;
}

export async function saveDraftCms(
  token: string,
  actor: ClientAdminActor,
  cms: CmsState
): Promise<void> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl('/api/admin/cms/draft'),
      {
        method: 'PUT',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ cms }),
      },
      { retryOnTransient: false }
    );
    await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      await saveCmsClient({ cms, mode: 'draft', actor });
      return;
    }
    throw error;
  }
}

export async function publishLiveCms(
  token: string,
  actor: ClientAdminActor,
  cms: CmsState
): Promise<void> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl('/api/admin/cms/publish'),
      {
        method: 'POST',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ cms }),
      },
      { retryOnTransient: false }
    );
    await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      await saveCmsClient({ cms, mode: 'publish', actor });
      return;
    }
    throw error;
  }
}

export function stripEntityAuditFields<T extends CmsRelease | CmsArtist | CmsEvent>(
  entity: T
): T {
  const clone = { ...entity } as Record<string, unknown>;
  delete clone.createdAt;
  delete clone.updatedAt;
  delete clone.updatedBy;
  return clone as T;
}

export async function saveCmsEntityRecord(
  token: string,
  actor: ClientAdminActor,
  params: {
    entityType: 'releases' | 'artists' | 'events';
    entity: CmsRelease | CmsArtist | CmsEvent;
    sortOrder?: number;
    mode: 'draft' | 'publish';
  }
): Promise<{ publishStatus: PublishStatus; entity?: CmsRelease | CmsArtist | CmsEvent }> {
  const sanitizedEntity = stripEntityAuditFields(params.entity);
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl(
        `/api/admin/cms/entities/${params.entityType}/${encodeURIComponent(sanitizedEntity.id)}`
      ),
      {
        method: 'PUT',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          entity: sanitizedEntity,
          sortOrder: params.sortOrder,
          mode: params.mode,
        }),
      },
      { retryOnTransient: false }
    );
    const payload = await parseResponse<{
      ok: boolean;
      publishStatus: PublishStatus;
      entity?: CmsRelease | CmsArtist | CmsEvent;
    }>(response);
    return { publishStatus: payload.publishStatus, entity: payload.entity };
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      return saveCmsEntityClient({ ...params, entity: sanitizedEntity, actor });
    }
    throw error;
  }
}

export async function saveTicketedShowRecord(
  token: string,
  actor: ClientAdminActor,
  params: {
    ticketedEvent: CmsTicketedEvent;
    mode: 'draft' | 'publish';
  }
): Promise<{ publishStatus: 'draft' | 'published'; ticketedEvent: CmsTicketedEvent }> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl('/api/admin/cms/show'),
      {
        method: 'PUT',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ticketedEvent: params.ticketedEvent,
          mode: params.mode,
        }),
      },
      { retryOnTransient: false }
    );
    const payload = await parseResponse<{
      ok: boolean;
      publishStatus: 'draft' | 'published';
      ticketedEvent: CmsTicketedEvent;
    }>(response);
    return {
      publishStatus: payload.publishStatus,
      ticketedEvent: payload.ticketedEvent,
    };
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      return saveTicketedShowClient({ ...params, actor });
    }
    throw error;
  }
}

export async function saveSiteContentRecord(
  token: string,
  actor: ClientAdminActor,
  params: {
    patch: Partial<
      Pick<
        CmsState,
        | 'homepageHero'
        | 'aboutVisual'
        | 'promotionalGraphics'
        | 'homepageContent'
        | 'aboutContent'
        | 'siteSettings'
      >
    >;
    mode: 'draft' | 'publish';
  }
): Promise<{ publishStatus: 'draft' | 'published' }> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl('/api/admin/cms/site-content'),
      {
        method: 'PUT',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          patch: params.patch,
          mode: params.mode,
        }),
      },
      { retryOnTransient: false }
    );
    const payload = await parseResponse<{
      ok: boolean;
      publishStatus: 'draft' | 'published';
    }>(response);
    return { publishStatus: payload.publishStatus };
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      return saveSiteContentClient({ ...params, actor });
    }
    throw error;
  }
}

export async function fetchMigrationDryRun(
  token: string,
  actor: ClientAdminActor
): Promise<MigrationDryRunReport> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl('/api/admin/migrate/dry-run'),
      {
        headers: authHeaders(token),
        cache: 'no-store',
      },
      { retryOnTransient: true }
    );
    const payload = await parseResponse<{ report: MigrationDryRunReport }>(response);
    return payload.report;
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      const snapResponse = await fetchWithTransientRetry(
        resolveApiUrl('/api/admin/migration/snapshot'),
        {
          headers: authHeaders(token),
          cache: 'no-store',
        },
        { retryOnTransient: true }
      );
      const snapshot = await parseResponse<{
        plan: FilteredMigrationPlan;
        sourceFound: { localCmsFile: boolean; localMediaFile: boolean };
      }>(snapResponse);
      return dryRunMigrationClient({
        plan: snapshot.plan,
        sourceFound: snapshot.sourceFound,
        actor,
      });
    }
    throw error;
  }
}

export async function runNonDestructiveMigration(
  token: string,
  actor: ClientAdminActor,
  confirmed: boolean
): Promise<MigrationSummary> {
  if (confirmed !== true) {
    throw new Error('Explicit confirmation is required before executing Firestore migration.');
  }

  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl('/api/admin/migrate'),
      {
        method: 'POST',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmed: true }),
      },
      { retryOnTransient: false }
    );
    const payload = await parseResponse<{ summary: MigrationSummary }>(response);
    return payload.summary;
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      const snapResponse = await fetchWithTransientRetry(
        resolveApiUrl('/api/admin/migration/snapshot'),
        {
          headers: authHeaders(token),
          cache: 'no-store',
        },
        { retryOnTransient: true }
      );
      const snapshot = await parseResponse<{
        plan: FilteredMigrationPlan;
        sourceFound: { localCmsFile: boolean; localMediaFile: boolean };
      }>(snapResponse);
      return migrateRecordsNonDestructiveClient({
        plan: snapshot.plan,
        sourceFound: snapshot.sourceFound,
        actor,
      });
    }
    throw error;
  }
}

export async function deleteCmsEntityRecord(
  token: string,
  actor: ClientAdminActor,
  entityType: 'releases' | 'artists' | 'events',
  id: string
): Promise<void> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl(`/api/admin/${entityType}/${encodeURIComponent(id)}`),
      {
        method: 'DELETE',
        headers: authHeaders(token),
      },
      { retryOnTransient: false }
    );
    await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      await deleteCmsEntityClient({ entityType, id, actor });
      return;
    }
    throw error;
  }
}

export async function reviewDemoSubmission(
  token: string,
  actor: ClientAdminActor,
  params: { id: string; reviewStatus: DemoReviewStatus; reviewerNotes?: string }
): Promise<void> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl(`/api/admin/demos/${encodeURIComponent(params.id)}`),
      {
        method: 'PATCH',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reviewStatus: params.reviewStatus,
          reviewerNotes: params.reviewerNotes,
        }),
      },
      { retryOnTransient: false }
    );
    await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      await updateDemoSubmissionClient({ ...params, actor });
      return;
    }
    throw error;
  }
}

export async function updateTicketOrderRecord(
  token: string,
  actor: ClientAdminActor,
  params: { id: string; status: TicketOrderStatus; internalNotes?: string }
): Promise<void> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl(`/api/admin/tickets/${encodeURIComponent(params.id)}`),
      {
        method: 'PATCH',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: params.status,
          internalNotes: params.internalNotes,
        }),
      },
      { retryOnTransient: false }
    );
    await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      await updateTicketOrderClient({ ...params, actor });
      return;
    }
    throw error;
  }
}

export async function updatePaymentTransactionRecord(
  token: string,
  actor: ClientAdminActor,
  params: {
    id: string;
    status?: Extract<PaymentTransactionStatus, 'refund_requested' | 'refunded'>;
    reconciliationStatus: PaymentReconciliationStatus;
    refundReferenceId?: string;
    refundReason?: string;
    refundNotes?: string;
  }
): Promise<void> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl(`/api/admin/payments/${encodeURIComponent(params.id)}`),
      {
        method: 'PATCH',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: params.status,
          reconciliationStatus: params.reconciliationStatus,
          refundReferenceId: params.refundReferenceId,
          refundReason: params.refundReason,
          refundNotes: params.refundNotes,
        }),
      },
      { retryOnTransient: false }
    );
    await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      await updatePaymentTransactionClient({ ...params, actor });
      return;
    }
    throw error;
  }
}

export async function saveAdminAccount(
  token: string,
  _actor: ClientAdminActor,
  params: { uid: string; email: string; displayName: string; role: AdminRole; active: boolean }
): Promise<void> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl('/api/admin/admins'),
      {
        method: 'POST',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(params),
      },
      { retryOnTransient: false }
    );
    await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      throw new Error(
        'Administrator role changes execute exclusively on the trusted backend (Firebase Admin SDK). Attach a runtime service account with roles/datastore.user to modify the admins collection.'
      );
    }
    throw error;
  }
}

export async function removeAdminAccount(
  token: string,
  _actor: ClientAdminActor,
  uid: string
): Promise<void> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl(`/api/admin/admins/${encodeURIComponent(uid)}`),
      {
        method: 'DELETE',
        headers: authHeaders(token),
      },
      { retryOnTransient: false }
    );
    await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      throw new Error(
        'Administrator account removal executes exclusively on the trusted backend (Firebase Admin SDK). Attach a runtime service account with roles/datastore.user to modify the admins collection.'
      );
    }
    throw error;
  }
}

export async function bootstrapSuperAdminAccount(
  token: string,
  _actor: ClientAdminActor
): Promise<{ status: 'created' | 'already_exists'; uid: string; email: string }> {
  try {
    const response = await fetchWithTransientRetry(
      resolveApiUrl('/api/admin/bootstrap-super-admin'),
      {
        method: 'POST',
        headers: authHeaders(token),
      },
      { retryOnTransient: false }
    );
    return await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      throw new Error(
        'Super Admin bootstrap executes exclusively on the trusted backend (Firebase Admin SDK). Until backend Firestore IAM is attached, your verified owner account remains active via Firestore rules.'
      );
    }
    throw error;
  }
}
