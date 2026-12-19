export type CashfreeCheckoutMode = 'sandbox' | 'production';

export interface StoredTicketSession {
  orderId: string;
  referenceId: string;
  statusToken: string;
  savedAt: string;
}

interface CashfreeSdkInstance {
  checkout(options: {
    paymentSessionId: string;
    redirectTarget?: '_self' | '_blank' | '_top' | '_modal';
  }): Promise<{
    error?: { message?: string };
    redirect?: boolean;
    paymentDetails?: { paymentMessage?: string };
  }>;
}

declare global {
  interface Window {
    Cashfree?: (options: { mode: CashfreeCheckoutMode }) => CashfreeSdkInstance;
  }
}

const CASHFREE_SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';
const STORAGE_PREFIX = 'chenab_ticket_session_';

let sdkLoadPromise: Promise<void> | null = null;

export function loadCashfreeSdk(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Cashfree SDK can only load in a browser.'));
  }
  if (typeof window.Cashfree === 'function') {
    return Promise.resolve();
  }
  if (sdkLoadPromise) {
    return sdkLoadPromise;
  }

  sdkLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${CASHFREE_SDK_URL}"]`
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          sdkLoadPromise = null;
          reject(new Error('Failed to load Cashfree checkout script.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = CASHFREE_SDK_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      if (typeof window.Cashfree === 'function') {
        resolve();
      } else {
        sdkLoadPromise = null;
        reject(new Error('Cashfree checkout SDK did not initialize correctly.'));
      }
    };
    script.onerror = () => {
      sdkLoadPromise = null;
      reject(new Error('Unable to load Cashfree checkout. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  });

  return sdkLoadPromise;
}

export async function openCashfreeCheckout(input: {
  paymentSessionId: string;
  environment: CashfreeCheckoutMode;
  redirectTarget?: '_self' | '_modal';
}): Promise<{
  error?: { message?: string };
  redirect?: boolean;
  paymentDetails?: { paymentMessage?: string };
}> {
  await loadCashfreeSdk();
  if (typeof window.Cashfree !== 'function') {
    throw new Error('Cashfree checkout SDK is unavailable.');
  }
  const instance = window.Cashfree({ mode: input.environment });
  return instance.checkout({
    paymentSessionId: input.paymentSessionId,
    redirectTarget: input.redirectTarget ?? '_modal',
  });
}

export function saveTicketSession(session: Omit<StoredTicketSession, 'savedAt'>): void {
  const payload = JSON.stringify({
    ...session,
    savedAt: new Date().toISOString(),
  } satisfies StoredTicketSession);
  const key = `${STORAGE_PREFIX}${session.orderId}`;
  try {
    window.sessionStorage.setItem(key, payload);
  } catch {
    // ignore storage quota errors
  }
  try {
    window.localStorage.setItem(key, payload);
  } catch {
    // ignore storage quota errors
  }
}

export function loadTicketSession(orderId: string): StoredTicketSession | null {
  if (!orderId) return null;
  const key = `${STORAGE_PREFIX}${orderId}`;
  try {
    const raw =
      window.sessionStorage.getItem(key) ?? window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTicketSession>;
    if (
      typeof parsed.orderId === 'string' &&
      typeof parsed.statusToken === 'string' &&
      parsed.statusToken.length >= 16
    ) {
      return {
        orderId: parsed.orderId,
        referenceId: typeof parsed.referenceId === 'string' ? parsed.referenceId : parsed.orderId,
        statusToken: parsed.statusToken,
        savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}
