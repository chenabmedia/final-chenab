/**
 * One-time, dry-run-first cleanup script to remove all active events and live shows
 * from CHENAB Media Firestore.
 *
 * Safety guarantees:
 * - Defaults to DRY RUN (no writes) unless `--apply` is explicitly passed.
 * - Permanently deletes records ONLY when zero ticketOrders, paymentTransactions,
 *   issuedTickets, refunds, or check-ins reference them.
 * - Archives records that have historical ticketing/payment data so financial records
 *   remain intact while the event/show is removed from public listings.
 * - Never modifies unrelated sitePages fields (homepageHero, releases, artists, etc.).
 *
 * Usage:
 *   npx tsx scripts/remove-all-active-events.ts
 *   npx tsx scripts/remove-all-active-events.ts --include-drafts
 *   npx tsx scripts/remove-all-active-events.ts --apply
 *   npx tsx scripts/remove-all-active-events.ts --apply --include-drafts --actor-email=you@example.com
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

// Load local env files before importing firebaseAdmin so service-account credentials are picked up.
for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.resolve(process.cwd(), envFile);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

function parseFlagValue(args: string[], prefix: string): string | undefined {
  const match = args.find((arg) => arg.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1).trim() : undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const includeDrafts = args.includes('--include-drafts');
  const actorEmailOverride = parseFlagValue(args, '--actor-email');

  const {
    SERVER_FIREBASE_PROJECT_ID,
    SERVER_FIRESTORE_DATABASE_ID,
    getAdminSdkCredentialStatus,
  } = await import('../src/server/firebaseAdmin');

  // Dynamic import ensures dotenv runs before firebase-admin initializes.
  const rbac = await import('../src/lib/adminRbac');
  const { executeActiveEventsCleanup, planActiveEventsCleanup } = await import(
    '../src/server/activeEventsCleanup'
  );

  const credStatus = getAdminSdkCredentialStatus();
  if (!credStatus.valid) {
    console.error(`[cleanup] Invalid Firebase Admin credentials: ${credStatus.reason}`);
    process.exitCode = 1;
    return;
  }

  const actorEmail = (actorEmailOverride || rbac.SOLE_SUPER_ADMIN_EMAIL).trim().toLowerCase();
  const actor = {
    uid: rbac.SOLE_SUPER_ADMIN_UID || 'cli-cleanup',
    email: actorEmail,
    displayName: 'CLI Active Events Cleanup',
    role: 'super_admin' as const,
    isBootstrapped: true,
  };

  console.log('=== CHENAB Media — Active Events & Shows Cleanup ===');
  console.log(`Project:        ${SERVER_FIREBASE_PROJECT_ID}`);
  console.log(`Database:       ${SERVER_FIRESTORE_DATABASE_ID}`);
  console.log(`Credentials:    ${credStatus.mode}`);
  console.log(`Mode:           ${apply ? 'APPLY (writes enabled)' : 'DRY RUN (read-only preview)'}`);
  console.log(`Include drafts: ${includeDrafts ? 'yes' : 'no'}`);
  console.log(`Audit actor:    ${actor.email}`);
  console.log('');

  const plan = await planActiveEventsCleanup({ includeDrafts });

  if (!plan.ticketedShow) {
    console.log('Featured Ticketed Show (sitePages/*/ticketedEvent): NONE ACTIVE');
  } else {
    const s = plan.ticketedShow;
    console.log(`Featured Ticketed Show: "${s.title}" [${s.showIds.join(', ') || 'no-id'}]`);
    console.log(`  Draft status:     ${s.draftStatus ?? 'none'}`);
    console.log(`  Published status: ${s.publishedStatus ?? 'none'}`);
    console.log(`  Action:           ${s.action.toUpperCase()} — ${s.reason}`);
  }
  console.log('');

  if (plan.events.length === 0) {
    console.log('Events collection (events/*): 0 documents found.');
  } else {
    console.log(`Events collection (events/*): ${plan.events.length} document(s)`);
    for (const ev of plan.events) {
      console.log(
        `  - [${ev.action.toUpperCase()}] ${ev.id} ("${ev.title}") [publishStatus=${ev.publishStatus}, status=${ev.status || 'none'}] — ${ev.reason}`
      );
    }
  }
  console.log('');

  console.log(
    `Summary: show(delete=${plan.counts.showToDelete}, archive=${plan.counts.showToArchive}) | events(delete=${plan.counts.eventsToDelete}, archive=${plan.counts.eventsToArchive}, skip=${plan.counts.eventsSkipped})`
  );

  if (!apply) {
    console.log('');
    console.log('DRY RUN complete. No changes were written to Firestore.');
    console.log('Re-run with --apply to execute this plan.');
    return;
  }

  const totalActions =
    plan.counts.showToDelete +
    plan.counts.showToArchive +
    plan.counts.eventsToDelete +
    plan.counts.eventsToArchive;

  if (totalActions === 0) {
    console.log('');
    console.log('Nothing to remove or archive.');
    return;
  }

  console.log('');
  console.log('Executing cleanup...');
  const result = await executeActiveEventsCleanup({ plan, actor, apply: true });
  for (const item of result.executed) {
    console.log(
      `  [${item.action.toUpperCase()}] ${item.target}:${item.id} ("${item.title}")${item.reason ? ` — ${item.reason}` : ''}`
    );
  }
  console.log('');
  console.log('Cleanup complete.');
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[cleanup] Failed: ${msg}`);
  if (
    msg.toLowerCase().includes('credential') ||
    msg.toLowerCase().includes('default credentials') ||
    msg.toLowerCase().includes('unauthenticated')
  ) {
    console.error(
      '[cleanup] Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS before running this script.'
    );
  }
  process.exitCode = 1;
});
