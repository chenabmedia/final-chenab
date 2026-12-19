import type { IssuedTicketRecord, IssuedTicketStatus, TicketOrderRecord } from '../types/media';
import type { MinimalTicketingDb } from './ticketIssuance';

export interface GateOrderLookupMatch {
  orderId: string;
  referenceId: string;
  eventTitle: string;
  categoryName: string;
  quantity: number;
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone: string;
  orderStatus: string;
  paymentStatus: string;
  tickets: IssuedTicketRecord[];
}

export function normalizePhoneDigits(raw: string): string {
  return raw.replace(/\D+/g, '');
}

function phoneMatches(storedPhone: string, queryDigits: string): boolean {
  const storedDigits = normalizePhoneDigits(storedPhone);
  if (!storedDigits || queryDigits.length < 7) return false;
  if (storedDigits === queryDigits) return true;
  if (queryDigits.length >= 10 && storedDigits.length >= 10) {
    return storedDigits.slice(-10) === queryDigits.slice(-10);
  }
  return storedDigits.endsWith(queryDigits);
}

/**
 * Read-only mobile-number booking lookup for gate staff.
 * NEVER checks in or modifies any ticket — staff must explicitly select an individual ticket
 * or scan its unique QR code to record entry.
 */
export async function lookupBookingsByPhone(
  db: MinimalTicketingDb,
  rawPhone: string
): Promise<
  | { ok: true; matches: GateOrderLookupMatch[] }
  | { ok: false; status: number; code: string; error: string }
> {
  const queryDigits = normalizePhoneDigits(rawPhone);
  if (queryDigits.length < 7 || queryDigits.length > 15) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PHONE',
      error: 'Enter a valid mobile number (7 to 15 digits).',
    };
  }

  const ordersCol = db.collection('ticketOrders') as MinimalTicketingDb['collection'] extends (
    ...args: any[]
  ) => infer R
    ? R & {
        limit?: (n: number) => {
          get: () => Promise<{ docs: Array<{ id: string; data: () => Record<string, unknown> | undefined }> }>;
        };
      }
    : never;

  const ordersSnap = ordersCol.limit
    ? await ordersCol.limit(200).get()
    : await (ordersCol.where ? ordersCol.where('attendeePhone', '==', rawPhone.trim()).get() : Promise.resolve({ docs: [] }));

  const matchedOrders = ordersSnap.docs
    .map((d) => ({ id: d.id, data: (d.data() ?? {}) as Partial<TicketOrderRecord> & Record<string, unknown> }))
    .filter((o) => typeof o.data.attendeePhone === 'string' && phoneMatches(o.data.attendeePhone, queryDigits));

  const matches: GateOrderLookupMatch[] = [];
  const ticketsCol = db.collection('issuedTickets');

  for (const order of matchedOrders.slice(0, 20)) {
    let tickets: IssuedTicketRecord[] = [];
    if (ticketsCol.where) {
      const tSnap = await ticketsCol.where('orderId', '==', order.id).get();
      tickets = tSnap.docs
        .map((d) => {
          const raw = d.data() ?? {};
          const { qrTokenHash: _omitHash, ...safe } = raw;
          void _omitHash;
          return { ...(safe as unknown as IssuedTicketRecord), id: d.id };
        })
        .sort((a, b) => a.seatNumber - b.seatNumber);
    }

    matches.push({
      orderId: order.id,
      referenceId: String(order.data.referenceId ?? order.id),
      eventTitle: String(order.data.eventTitle ?? ''),
      categoryName: String(order.data.categoryName ?? ''),
      quantity: Number(order.data.quantity ?? tickets.length ?? 0),
      attendeeName: String(order.data.attendeeName ?? ''),
      attendeeEmail: String(order.data.attendeeEmail ?? ''),
      attendeePhone: String(order.data.attendeePhone ?? ''),
      orderStatus: String(order.data.status ?? 'pending'),
      paymentStatus: String(order.data.paymentStatus ?? 'pending'),
      tickets,
    });
  }

  return { ok: true, matches };
}

/**
 * Checks in ONE explicitly selected ticket ID atomically.
 * Rejects refunded, cancelled, and already checked-in tickets.
 */
export async function checkInTicketById(
  db: MinimalTicketingDb,
  input: {
    ticketId: string;
    actorEmail: string;
    actorUid: string;
    actorRole: string;
  }
): Promise<
  | { ok: true; action: 'checked_in'; ticket: IssuedTicketRecord }
  | { ok: false; status: number; code: string; error: string; ticket?: IssuedTicketRecord }
> {
  const cleanId = input.ticketId.trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{3,128}$/.test(cleanId)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_TICKET_ID',
      error: 'Invalid ticket ID format.',
    };
  }

  return db.runTransaction(async (tx) => {
    const ticketRef = db.collection('issuedTickets').doc(cleanId);
    const ticketSnap = await tx.get(ticketRef);
    if (!ticketSnap.exists) {
      return {
        ok: false as const,
        status: 404,
        code: 'TICKET_NOT_FOUND',
        error: 'Issued ticket not found.',
      };
    }

    const raw = ticketSnap.data() ?? {};
    const { qrTokenHash: _omitHash, ...safe } = raw;
    void _omitHash;
    const ticket = { ...(safe as unknown as IssuedTicketRecord), id: cleanId };

    if (ticket.status === 'refunded') {
      return {
        ok: false as const,
        status: 409,
        code: 'TICKET_REFUNDED',
        error: 'This ticket has been refunded and cannot be used for entry.',
        ticket,
      };
    }
    if (ticket.status === 'cancelled') {
      return {
        ok: false as const,
        status: 409,
        code: 'TICKET_CANCELLED',
        error: 'This ticket has been cancelled and cannot be used for entry.',
        ticket,
      };
    }
    if (ticket.status === 'checked_in') {
      return {
        ok: false as const,
        status: 409,
        code: 'TICKET_ALREADY_CHECKED_IN',
        error: `Ticket already checked in${ticket.checkedInAt ? ` at ${ticket.checkedInAt}` : ''}.`,
        ticket,
      };
    }

    const nowIso = new Date().toISOString();
    tx.update(ticketRef, {
      status: 'checked_in' satisfies IssuedTicketStatus,
      checkedInAt: nowIso,
      checkedInBy: input.actorEmail,
      updatedAt: nowIso,
    });

    const auditRef = db.collection('auditLogs').doc(`audit_gate_checkin_${cleanId}_${Date.now()}`);
    tx.set(auditRef, {
      action: 'ticket.check_in',
      resourceType: 'issuedTickets',
      resourceId: cleanId,
      actorUid: input.actorUid,
      actorEmail: input.actorEmail,
      actorRole: input.actorRole,
      summary: `Gate checked in ticket ${cleanId} for ${ticket.attendeeName}`,
      createdAt: nowIso,
    });

    return {
      ok: true as const,
      action: 'checked_in' as const,
      ticket: {
        ...ticket,
        status: 'checked_in',
        checkedInAt: nowIso,
        checkedInBy: input.actorEmail,
        updatedAt: nowIso,
      },
    };
  });
}

/**
 * Returns recent checked-in tickets ordered newest-first, omitting qrTokenHash.
 */
export async function listRecentCheckIns(
  db: MinimalTicketingDb,
  maxItems = 50
): Promise<IssuedTicketRecord[]> {
  const col = db.collection('issuedTickets');
  if (!col.where) return [];
  const q = col.where('status', '==', 'checked_in');
  const snap = q.limit ? await q.limit(Math.min(100, Math.max(1, maxItems))).get() : await q.get();
  return snap.docs
    .map((d) => {
      const raw = d.data() ?? {};
      const { qrTokenHash: _omitHash, ...safe } = raw;
      void _omitHash;
      return { ...(safe as unknown as IssuedTicketRecord), id: d.id };
    })
    .sort((a, b) => (b.checkedInAt || '').localeCompare(a.checkedInAt || ''))
    .slice(0, maxItems);
}
