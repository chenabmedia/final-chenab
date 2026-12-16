# CHENAB Media — Provider-Independent Ticketing & Payment Architecture

Online payment processing is intentionally **disabled** until CHENAB Media selects an approved payment gateway and completes merchant KYC / bank verification. The codebase provides a clean, provider-neutral preparation layer ready for future integration without locking into any single processor.

---

## 1. Architecture Boundaries

| Layer | File | Responsibility |
| :--- | :--- | :--- |
| **Client Gateway Contract** | `src/lib/payments/paymentGateway.ts` | Defines `PaymentGatewayAdapter`, `PaymentGatewayStatus`, `TicketPaymentOrderIntent`, and `UnselectedPaymentGatewayAdapter` (`configured: false`, `checkoutEnabled: false`, `mode: "approval-pending"`). |
| **Server Preparation Layer** | `src/server/ticketingPayments.ts` | Defines `PaymentServerAdapter`, server-side ticket total calculation (`computeAuthoritativeTicketTotal`), constant-time HMAC verification (`verifyHmacSha256Signature`), idempotency key checks, atomic Firestore transactions (`prepareTicketOrderWithInventoryTransaction`), and webhook reconciliation (`reconcileVerifiedWebhookTransaction`). |
| **Public Ticket UI** | `src/pages/TicketPage.tsx` | Collects attendee name/email/phone and prepares read-only order summaries without collecting card, UPI, or bank credentials or calling live payment endpoints. |
| **Admin Ledger & Reconciliation** | `src/components/admin/PaymentManagementSection.tsx` | Displays gateway readiness and allows `admin` / `super_admin` reconciliation and refund state tracking on `paymentTransactions`. |

---

## 2. Security Guarantees Built Into the Preparation Layer

1. **No Live Checkout Routes Exposed:** `server.ts` intentionally mounts zero public order-creation or webhook endpoints while `PAYMENT_CHECKOUT_ENABLED` is `false`.
2. **Authoritative Server Pricing:** Total amounts are always recomputed from published Firestore `sitePages/published` `ticketedEvent.categories` using integer quantity and max-per-order checks. Client-submitted prices are never trusted.
3. **Idempotency Keys & Deterministic Order IDs:** `normalizeIdempotencyKey()` validates client keys (`8..128` safe ASCII chars) and maps replays deterministically to the same `ticketOrders/{orderId}` document inside a Firestore transaction, preventing double bookings and duplicate inventory decrements.
4. **Atomic Ticket Inventory Transaction:** `prepareTicketOrderWithInventoryTransaction()` reads and decrements `availableQuantity` atomically inside `db.runTransaction(...)`, returning HTTP `409 INSUFFICIENT_TICKET_INVENTORY` on oversell attempts.
5. **Constant-Time Webhook Signature Verification:** `verifyHmacSha256Signature()` validates SHA-256 HMAC digests with `crypto.timingSafeEqual` and fails closed on missing secrets or malformed hex signatures.
6. **Strict Payment State Machine & Refund Reconciliation:** `transitionPaymentStatus()` blocks duplicate `captured -> captured` transitions and permits only valid forward transitions (`pending -> authorized | captured | failed`, `authorized -> captured | failed`, `captured -> refund_requested -> refunded`). Failed webhook outcomes restore category inventory inside the same transaction.

---

## 3. Firestore Collections & RBAC (`firestore.rules`)

- **`ticketOrders/{orderId}`**: Read/write restricted to `admin` and sole `super_admin` (`isAdminOrSuper()`), schema-validated (`currency == 'INR'`, valid order & payment statuses). Clients cannot directly create or tamper with ticket orders.
- **`paymentTransactions/{transactionId}`**: Read/write restricted to `admin` and sole `super_admin` (`isAdminOrSuper()`), `provider` is stored as a validated non-empty string (`maxLength: 64`) rather than tied to any single processor.

---

## 4. Activating Live Checkout Later (After Gateway Approval)

Once a payment gateway (for example Cashfree, PayU, Razorpay, or Stripe India) approves CHENAB Media:

1. Implement `PaymentServerAdapter` for the selected provider in `src/server/payments/<provider>ServerAdapter.ts`.
2. Set strictly server-side environment secrets in Render (`PAYMENT_GATEWAY_PROVIDER`, `PAYMENT_WEBHOOK_SECRET`, provider API keys, and `PAYMENT_CHECKOUT_ENABLED="true"`).
3. Mount `POST /api/tickets/create-order` (with rate limiting and App Check / bot protection) and `POST /api/payments/webhook` (using `express.raw({ type: 'application/json' })` for raw-body signature verification) calling `prepareTicketOrderWithInventoryTransaction()` and `reconcileVerifiedWebhookTransaction()`.
4. Build and deploy updated client configuration (`VITE_PAYMENT_PROVIDER`, `VITE_PAYMENT_CHECKOUT_ENABLED="true"`).
