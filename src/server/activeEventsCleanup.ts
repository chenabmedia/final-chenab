import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  hasActiveTicketedShow,
  type ShowDependentRecordsSummary,
} from '../lib/cmsShowHelpers';
import type { CmsEvent, CmsTicketedEvent } from '../types/media';
import { AdminValidationError, MediaForbiddenError } from './errorHandling';
import {
  adminDb,
  archiveTicketedShowAdminSdk,
  deleteCmsEntityAdminSdk,
  deleteTicketedShowAdminSdk,
  generateAuditLogId,
  inspectShowDependentRecordsAdminSdk,
  SERVER_FIREBASE_PROJECT_ID,
  SERVER_FIRESTORE_DATABASE_ID,
  ShowHasDependentRecordsError,
  type VerifiedAdminActor,
} from './firebaseAdmin';

type QueryableDbClient = Pick<Firestore, 'collection' | 'runTransaction'>;

export type CleanupActionKind = 'delete' | 'archive' | 'skip';

export interface PlannedShowCleanup {
  target: 'ticketedEvent';
  showIds: string[];
  associatedEventId?: string;
  title: string;
  draftStatus?: string;
  publishedStatus?: string;
  action: CleanupActionKind;
  reason: string;
  dependencies: ShowDependentRecordsSummary;
}

export interface PlannedEventCleanup {
  target: 'event';
  id: string;
  title: string;
  publishStatus: string;
  status: string;
  action: CleanupActionKind;
  reason: string;
  dependencies: ShowDependentRecordsSummary;
}

export interface ActiveEventsCleanupPlan {
  projectId: string;
  databaseId: string;
  generatedAt: string;
  includeDrafts: boolean;
  ticketedShow: PlannedShowCleanup | null;
  events: PlannedEventCleanup[];
  counts: {
    showToDelete: number;
    showToArchive: number;
    eventsToDelete: number;
    eventsToArchive: number;
    eventsSkipped: number;
    totalOrdersAffected: number;
    totalPaymentsAffected: number;
    totalIssuedTicketsAffected: number;
    totalRefundsAffected: number;
    totalCheckInsAffected: number;
  };
}

export interface CleanupActionResult {
  target: 'ticketedEvent' | 'event';
  id: string;
  title: string;
  action: 'deleted' | 'archived' | 'skipped';
  previousStatus: string;
  finalStatus: string;
  reason?: string;
  dependencies: ShowDependentRecordsSummary;
}

export interface ActiveEventsCleanupResult {
  dryRun: boolean;
  projectId: string;
  databaseId: string;
  executedAt: string;
  plan: ActiveEventsCleanupPlan;
  executed: CleanupActionResult[];
  summary: {
    deleted: number;
    archived: number;
    skipped: number;
    ordersPreserved: number;
    paymentsPreserved: number;
    issuedTicketsPreserved: number;
    refundsPreserved: number;
    checkInsPreserved: number;
  };
}

function emptyDependencies(): ShowDependentRecordsSummary {
  return {
    hasDependencies: false,
    ticketOrders: 0,
    paymentTransactions: 0,
    issuedTickets: 0,
    refunds: 0,
    checkIns: 0,
    checkedAt: new Date().toISOString(),
  };
}

function mergeDependencies(summaries: ShowDependentRecordsSummary[]): ShowDependentRecordsSummary {
  const merged = emptyDependencies();
  for (const s of summaries) {
    merged.ticketOrders += s.ticketOrders;
    merged.paymentTransactions += s.paymentTransactions;
    merged.issuedTickets += s.issuedTickets;
    merged.refunds += s.refunds;
    merged.checkIns += s.checkIns;
  }
  merged.hasDependencies =
    merged.ticketOrders > 0 ||
    merged.paymentTransactions > 0 ||
    merged.issuedTickets > 0 ||
    merged.refunds > 0 ||
    merged.checkIns > 0;
  return merged;
}

function uniqueNonEmpty(values: Array<unknown>): string[] {
  const set = new Set<string>();
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) set.add(trimmed);
    }
  }
  return Array.from(set);
}

function isRecordArchived(ev: { publishStatus?: string; status?: string }): boolean {
  return ev.publishStatus === 'archived' || ev.status === 'Archive';
}

function formatDepShort(dep: ShowDependentRecordsSummary): string {
  const parts: string[] = [];
  if (dep.ticketOrders > 0) parts.push(`${dep.ticketOrders} orders`);
  if (dep.paymentTransactions > 0) parts.push(`${dep.paymentTransactions} payments`);
  if (dep.issuedTickets > 0) parts.push(`${dep.issuedTickets} tickets`);
  if (dep.refunds > 0) parts.push(`${dep.refunds} refunds`);
  if (dep.checkIns > 0) parts.push(`${dep.checkIns} check-ins`);
  return parts.join(', ');
}

/**
 * Inspects `sitePages/draft`, `sitePages/published`, and `events` to plan safe removal
 * of all active events and shows without mutating Firestore.
 */
export async function planActiveEventsCleanup(params?: {
  includeDrafts?: boolean;
  dbClient?: QueryableDbClient;
}): Promise<ActiveEventsCleanupPlan> {
  const includeDrafts = params?.includeDrafts === true;
  const dbClient = params?.dbClient ?? adminDb;

  const [draftSnap, publishedSnap, eventsSnap] = await Promise.all([
    dbClient.collection('sitePages').doc('draft').get(),
    dbClient.collection('sitePages').doc('published').get(),
    dbClient.collection('events').limit(500).get(),
  ]);

  const draftShow =
    draftSnap.exists &&
    draftSnap.data()?.ticketedEvent &&
    typeof draftSnap.data()?.ticketedEvent === 'object'
      ? (draftSnap.data()!.ticketedEvent as CmsTicketedEvent)
      : undefined;
  const pubShow =
    publishedSnap.exists &&
    publishedSnap.data()?.ticketedEvent &&
    typeof publishedSnap.data()?.ticketedEvent === 'object'
      ? (publishedSnap.data()!.ticketedEvent as CmsTicketedEvent)
      : undefined;

  const showIds = uniqueNonEmpty([pubShow?.id, draftShow?.id]);
  const associatedEventId =
    (typeof pubShow?.associatedEventId === 'string' && pubShow.associatedEventId.trim()) ||
    (typeof draftShow?.associatedEventId === 'string' && draftShow.associatedEventId.trim()) ||
    undefined;

  const showActive = hasActiveTicketedShow(pubShow) || hasActiveTicketedShow(draftShow);
  let ticketedShow: PlannedShowCleanup | null = null;

  if (showActive) {
    const depIds = uniqueNonEmpty([...showIds, associatedEventId]);
    const depSummaries = await Promise.all(
      depIds.map((id) => inspectShowDependentRecordsAdminSdk({ showId: id, dbClient }))
    );
    const mergedDeps = mergeDependencies(depSummaries);
    const title =
      (typeof pubShow?.title === 'string' && pubShow.title.trim()) ||
      (typeof draftShow?.title === 'string' && draftShow.title.trim()) ||
      showIds[0] ||
      'Live Show';

    ticketedShow = {
      target: 'ticketedEvent',
      showIds,
      ...(associatedEventId ? { associatedEventId } : {}),
      title,
      draftStatus: draftShow?.showStatus,
      publishedStatus: pubShow?.showStatus,
      action: mergedDeps.hasDependencies ? 'archive' : 'delete',
      reason: mergedDeps.hasDependencies
        ? `Has dependent records (${formatDepShort(mergedDeps)}); archive to preserve history`
        : 'No dependent ticket or payment records; safe to delete',
      dependencies: mergedDeps,
    };
  }

  const events: PlannedEventCleanup[] = [];
  for (const docSnap of eventsSnap.docs) {
    const data = (docSnap.data() ?? {}) as Partial<CmsEvent>;
    const title = (typeof data.title === 'string' && data.title.trim()) || docSnap.id;
    const publishStatus = typeof data.publishStatus === 'string' ? data.publishStatus : 'draft';
    const status = typeof data.status === 'string' ? data.status : '';

    if (isRecordArchived(data)) {
      events.push({
        target: 'event',
        id: docSnap.id,
        title,
        publishStatus,
        status,
        action: 'skip',
        reason: 'Already archived',
        dependencies: emptyDependencies(),
      });
      continue;
    }

    if (publishStatus !== 'published' && !includeDrafts) {
      events.push({
        target: 'event',
        id: docSnap.id,
        title,
        publishStatus,
        status,
        action: 'skip',
        reason: 'Draft event (enable "Include draft events" to remove)',
        dependencies: emptyDependencies(),
      });
      continue;
    }

    const linkedIds =
      associatedEventId === docSnap.id ? uniqueNonEmpty([docSnap.id, ...showIds]) : [docSnap.id];
    const depSummaries = await Promise.all(
      linkedIds.map((id) => inspectShowDependentRecordsAdminSdk({ showId: id, dbClient }))
    );
    const mergedDeps = mergeDependencies(depSummaries);

    events.push({
      target: 'event',
      id: docSnap.id,
      title,
      publishStatus,
      status,
      action: mergedDeps.hasDependencies ? 'archive' : 'delete',
      reason: mergedDeps.hasDependencies
        ? `Has dependent records (${formatDepShort(mergedDeps)}); archive & unpublish to preserve history`
        : 'No dependent ticket or payment records; safe to delete',
      dependencies: mergedDeps,
    });
  }

  const allPlannedDeps = [
    ...(ticketedShow ? [ticketedShow.dependencies] : []),
    ...events.filter((e) => e.action !== 'skip').map((e) => e.dependencies),
  ];
  const totals = mergeDependencies(allPlannedDeps);

  return {
    projectId: SERVER_FIREBASE_PROJECT_ID,
    databaseId: SERVER_FIRESTORE_DATABASE_ID,
    generatedAt: new Date().toISOString(),
    includeDrafts,
    ticketedShow,
    events,
    counts: {
      showToDelete: ticketedShow?.action === 'delete' ? 1 : 0,
      showToArchive: ticketedShow?.action === 'archive' ? 1 : 0,
      eventsToDelete: events.filter((e) => e.action === 'delete').length,
      eventsToArchive: events.filter((e) => e.action === 'archive').length,
      eventsSkipped: events.filter((e) => e.action === 'skip').length,
      totalOrdersAffected: totals.ticketOrders,
      totalPaymentsAffected: totals.paymentTransactions,
      totalIssuedTicketsAffected: totals.issuedTickets,
      totalRefundsAffected: totals.refunds,
      totalCheckInsAffected: totals.checkIns,
    },
  };
}

async function archiveEventAdminSdk(params: {
  id: string;
  actor: VerifiedAdminActor;
  dbClient: QueryableDbClient;
}): Promise<'archived' | 'skipped'> {
  let outcome: 'archived' | 'skipped' = 'skipped';
  await params.dbClient.runTransaction(async (tx) => {
    const ref = params.dbClient.collection('events').doc(params.id);
    const snap = await tx.get(ref);
    if (!snap.exists) {
      outcome = 'skipped';
      return;
    }
    const data = (snap.data() ?? {}) as Partial<CmsEvent>;
    if (isRecordArchived(data)) {
      outcome = 'skipped';
      return;
    }
    const title = (typeof data.title === 'string' && data.title.trim()) || params.id;

    tx.set(
      ref,
      {
        publishStatus: 'archived',
        status: 'Archive',
        updatedBy: params.actor.email,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.create(params.dbClient.collection('auditLogs').doc(generateAuditLogId()), {
      action: 'event.archive',
      resourceType: 'events',
      resourceId: params.id.slice(0, 128),
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      summary: `Archived & unpublished event "${title}" (${params.id}) during bulk active cleanup (historical records preserved)`.slice(
        0,
        500
      ),
      createdAt: FieldValue.serverTimestamp(),
    });
    outcome = 'archived';
  });
  return outcome;
}

function summarizeExecuted(executed: CleanupActionResult[]): ActiveEventsCleanupResult['summary'] {
  let deleted = 0;
  let archived = 0;
  let skipped = 0;
  let ordersPreserved = 0;
  let paymentsPreserved = 0;
  let issuedTicketsPreserved = 0;
  let refundsPreserved = 0;
  let checkInsPreserved = 0;

  for (const item of executed) {
    if (item.action === 'deleted') deleted += 1;
    else if (item.action === 'archived') archived += 1;
    else skipped += 1;

    if (item.action === 'archived') {
      ordersPreserved += item.dependencies.ticketOrders;
      paymentsPreserved += item.dependencies.paymentTransactions;
      issuedTicketsPreserved += item.dependencies.issuedTickets;
      refundsPreserved += item.dependencies.refunds;
      checkInsPreserved += item.dependencies.checkIns;
    }
  }

  return {
    deleted,
    archived,
    skipped,
    ordersPreserved,
    paymentsPreserved,
    issuedTicketsPreserved,
    refundsPreserved,
    checkInsPreserved,
  };
}

/**
 * Executes a planned cleanup idempotently. When `apply` is false (the default), zero writes occur.
 * Dependent ticket/payment/refund/check-in records are always preserved via archiving.
 */
export async function executeActiveEventsCleanup(params: {
  plan: ActiveEventsCleanupPlan;
  actor: VerifiedAdminActor;
  apply?: boolean;
  expectedProjectId?: string;
  dbClient?: QueryableDbClient;
}): Promise<ActiveEventsCleanupResult> {
  const apply = params.apply === true;
  const executedAt = new Date().toISOString();

  if (
    params.expectedProjectId &&
    params.expectedProjectId.trim() !== SERVER_FIREBASE_PROJECT_ID
  ) {
    throw new AdminValidationError(
      `Cleanup target project mismatch. Expected "${SERVER_FIREBASE_PROJECT_ID}".`
    );
  }

  if (!apply) {
    return {
      dryRun: true,
      projectId: SERVER_FIREBASE_PROJECT_ID,
      databaseId: SERVER_FIRESTORE_DATABASE_ID,
      executedAt,
      plan: params.plan,
      executed: [],
      summary: summarizeExecuted([]),
    };
  }

  if (params.actor.role === 'editor') {
    throw new MediaForbiddenError('Editors are not permitted to remove active events or shows.');
  }

  const dbClient = params.dbClient ?? adminDb;
  const executed: CleanupActionResult[] = [];

  if (params.plan.ticketedShow) {
    const show = params.plan.ticketedShow;
    const showLabelId = show.showIds[0] || 'ticketedEvent';
    const previousStatus = show.publishedStatus || show.draftStatus || 'active';

    // Re-check live state for idempotency so repeated clicks never duplicate audit logs or fail.
    const [liveDraftSnap, livePubSnap] = await Promise.all([
      dbClient.collection('sitePages').doc('draft').get(),
      dbClient.collection('sitePages').doc('published').get(),
    ]);
    const liveDraftShow = liveDraftSnap.exists
      ? (liveDraftSnap.data()?.ticketedEvent as CmsTicketedEvent | undefined)
      : undefined;
    const livePubShow = livePubSnap.exists
      ? (livePubSnap.data()?.ticketedEvent as CmsTicketedEvent | undefined)
      : undefined;

    if (!hasActiveTicketedShow(livePubShow) && !hasActiveTicketedShow(liveDraftShow)) {
      const alreadyArchived =
        livePubShow?.showStatus === 'Archive' || liveDraftShow?.showStatus === 'Archive';
      executed.push({
        target: 'ticketedEvent',
        id: showLabelId,
        title: show.title,
        action: 'skipped',
        previousStatus,
        finalStatus: alreadyArchived ? 'archived' : 'removed',
        reason: alreadyArchived ? 'Already archived' : 'Already removed',
        dependencies: show.dependencies,
      });
    } else if (show.action === 'archive') {
      try {
        await archiveTicketedShowAdminSdk({ actor: params.actor, dbClient });
        executed.push({
          target: 'ticketedEvent',
          id: showLabelId,
          title: show.title,
          action: 'archived',
          previousStatus,
          finalStatus: 'archived',
          reason: show.reason,
          dependencies: show.dependencies,
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'SHOW_NOT_FOUND') {
          executed.push({
            target: 'ticketedEvent',
            id: showLabelId,
            title: show.title,
            action: 'skipped',
            previousStatus,
            finalStatus: 'removed',
            reason: 'Already removed',
            dependencies: show.dependencies,
          });
        } else {
          throw err;
        }
      }
    } else if (show.action === 'delete') {
      try {
        await deleteTicketedShowAdminSdk({ actor: params.actor, dbClient });
        executed.push({
          target: 'ticketedEvent',
          id: showLabelId,
          title: show.title,
          action: 'deleted',
          previousStatus,
          finalStatus: 'removed',
          dependencies: show.dependencies,
        });
      } catch (err) {
        if (err instanceof ShowHasDependentRecordsError) {
          await archiveTicketedShowAdminSdk({ actor: params.actor, dbClient });
          executed.push({
            target: 'ticketedEvent',
            id: showLabelId,
            title: show.title,
            action: 'archived',
            previousStatus,
            finalStatus: 'archived',
            reason: 'New dependent records detected at write time; archived instead of deleted',
            dependencies: err.dependencies,
          });
        } else {
          throw err;
        }
      }
    }
  }

  for (const ev of params.plan.events) {
    const previousStatus = ev.status ? `${ev.publishStatus} (${ev.status})` : ev.publishStatus;
    if (ev.action === 'skip') {
      executed.push({
        target: 'event',
        id: ev.id,
        title: ev.title,
        action: 'skipped',
        previousStatus,
        finalStatus: isRecordArchived(ev) ? 'archived' : ev.publishStatus,
        reason: ev.reason,
        dependencies: ev.dependencies,
      });
      continue;
    }

    if (ev.action === 'archive') {
      const outcome = await archiveEventAdminSdk({ id: ev.id, actor: params.actor, dbClient });
      executed.push({
        target: 'event',
        id: ev.id,
        title: ev.title,
        action: outcome === 'archived' ? 'archived' : 'skipped',
        previousStatus,
        finalStatus: 'archived',
        reason: outcome === 'archived' ? ev.reason : 'Already archived or removed',
        dependencies: ev.dependencies,
      });
      continue;
    }

    try {
      await deleteCmsEntityAdminSdk({
        entityType: 'events',
        id: ev.id,
        actor: params.actor,
        dbClient,
      });
      executed.push({
        target: 'event',
        id: ev.id,
        title: ev.title,
        action: 'deleted',
        previousStatus,
        finalStatus: 'removed',
        dependencies: ev.dependencies,
      });
    } catch (err) {
      if (err instanceof ShowHasDependentRecordsError) {
        await archiveEventAdminSdk({ id: ev.id, actor: params.actor, dbClient });
        executed.push({
          target: 'event',
          id: ev.id,
          title: ev.title,
          action: 'archived',
          previousStatus,
          finalStatus: 'archived',
          reason: 'New dependent records detected at write time; archived instead of deleted',
          dependencies: err.dependencies,
        });
      } else if (err instanceof Error && err.message === 'ENTITY_NOT_FOUND') {
        executed.push({
          target: 'event',
          id: ev.id,
          title: ev.title,
          action: 'skipped',
          previousStatus,
          finalStatus: 'removed',
          reason: 'Already removed',
          dependencies: ev.dependencies,
        });
      } else {
        throw err;
      }
    }
  }

  return {
    dryRun: false,
    projectId: SERVER_FIREBASE_PROJECT_ID,
    databaseId: SERVER_FIRESTORE_DATABASE_ID,
    executedAt,
    plan: params.plan,
    executed,
    summary: summarizeExecuted(executed),
  };
}
