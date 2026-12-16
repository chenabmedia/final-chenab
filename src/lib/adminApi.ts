import type {
  AdminAccount,
  AdminAuthStatus,
  AdminRole,
  AssociatedEntityType,
  AuditLogEntry,
  CmsState,
  DemoReviewStatus,
  DemoSubmissionEntry,
  MediaCategory,
  MediaItem,
  MigrationDryRunReport,
  MigrationSummary,
  PaymentReconciliationStatus,
  PaymentTransactionRecord,
  PaymentTransactionStatus,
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
  saveMediaItemsClient,
  updateDemoSubmissionClient,
  updateMediaItemClient,
  updatePaymentTransactionClient,
  updateTicketOrderClient,
  type ClientAdminActor,
} from './firestoreClient';
import { resolveApiUrl } from './apiUrl';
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
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

function authHeaders(token: string | null): HeadersInit {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchAdminBackendStatus(token: string | null): Promise<AdminAuthStatus> {
  const response = await fetch(resolveApiUrl('/api/admin/auth/status'), {
    headers: authHeaders(token),
    cache: 'no-store',
  });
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
    const response = await fetch(resolveApiUrl('/api/admin/workspace'), {
      headers: authHeaders(token),
      cache: 'no-store',
    });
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

  const response = await fetch(resolveApiUrl('/api/admin/media/upload'), {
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

  const response = await fetch(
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
    const response = await fetch(
      resolveApiUrl(`/api/admin/media/${encodeURIComponent(updatedItem.id)}`),
      {
        method: 'PATCH',
        headers: {
          ...authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ item: updatedItem }),
      }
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

  const response = await fetch(
    resolveApiUrl(`/api/admin/media/${encodeURIComponent(target.id)}${qs ? `?${qs}` : ''}`),
    {
      method: 'DELETE',
      headers: authHeaders(token),
    }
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
    const response = await fetch(resolveApiUrl('/api/admin/cms/draft'), {
      method: 'PUT',
      headers: {
        ...authHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ cms }),
    });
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
    const response = await fetch(resolveApiUrl('/api/admin/cms/publish'), {
      method: 'POST',
      headers: {
        ...authHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ cms }),
    });
    await parseResponse(response);
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      await saveCmsClient({ cms, mode: 'publish', actor });
      return;
    }
    throw error;
  }
}

export async function fetchMigrationDryRun(
  token: string,
  actor: ClientAdminActor
): Promise<MigrationDryRunReport> {
  try {
    const response = await fetch(resolveApiUrl('/api/admin/migrate/dry-run'), {
      headers: authHeaders(token),
      cache: 'no-store',
    });
    const payload = await parseResponse<{ report: MigrationDryRunReport }>(response);
    return payload.report;
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      const snapResponse = await fetch(resolveApiUrl('/api/admin/migration/snapshot'), {
        headers: authHeaders(token),
        cache: 'no-store',
      });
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
    const response = await fetch(resolveApiUrl('/api/admin/migrate'), {
      method: 'POST',
      headers: {
        ...authHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ confirmed: true }),
    });
    const payload = await parseResponse<{ summary: MigrationSummary }>(response);
    return payload.summary;
  } catch (error) {
    if (error instanceof BackendIamRequiredError) {
      const snapResponse = await fetch(resolveApiUrl('/api/admin/migration/snapshot'), {
        headers: authHeaders(token),
        cache: 'no-store',
      });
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
    const response = await fetch(
      resolveApiUrl(`/api/admin/${entityType}/${encodeURIComponent(id)}`),
      {
        method: 'DELETE',
        headers: authHeaders(token),
      }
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
    const response = await fetch(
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
      }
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
    const response = await fetch(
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
      }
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
    const response = await fetch(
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
      }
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
    const response = await fetch(resolveApiUrl('/api/admin/admins'), {
      method: 'POST',
      headers: {
        ...authHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });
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
    const response = await fetch(resolveApiUrl(`/api/admin/admins/${encodeURIComponent(uid)}`), {
      method: 'DELETE',
      headers: authHeaders(token),
    });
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
    const response = await fetch(resolveApiUrl('/api/admin/bootstrap-super-admin'), {
      method: 'POST',
      headers: authHeaders(token),
    });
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
