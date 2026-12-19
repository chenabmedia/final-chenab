import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, History, LogOut, Phone, QrCode, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import {
  checkInGateTicketByIdApi,
  fetchAdminBackendStatus,
  fetchGateRecentCheckInsApi,
  lookupGateBookingsByPhoneApi,
  verifyTicketQrCode,
  type GateOrderLookupMatch,
  type QrVerifyResponse,
} from '../lib/adminApi';
import { useFirebaseAuth } from '../lib/firebaseAuthContext';
import type { AdminAuthStatus, IssuedTicketRecord } from '../types/media';

type GateTab = 'scan' | 'phone' | 'history';

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

const TICKET_STATUS_STYLE: Record<string, string> = {
  valid: 'border-[#444444] bg-[#F5F5F5] text-[#0A0A0A]',
  checked_in: 'border-[#333333] bg-[#1A1A1A] text-[#CCCCCC]',
  refunded: 'border-[#555555] bg-[#111111] text-[#AAAAAA]',
  cancelled: 'border-[#555555] bg-[#111111] text-[#AAAAAA]',
};

export function GateVerificationPage() {
  const { user, authReady, signInWithGoogle, signOutUser, getIdToken } =
    useFirebaseAuth();
  const authLoading = !authReady;
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [checkingRole, setCheckingRole] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<GateTab>('scan');
  const [qrInput, setQrInput] = useState('');
  const [qrBusy, setQrBusy] = useState(false);
  const [scanResult, setScanResult] = useState<QrVerifyResponse | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraMessage, setCameraMessage] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanLoopRef = useRef<number | null>(null);

  const [phoneQuery, setPhoneQuery] = useState('');
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneMatches, setPhoneMatches] = useState<GateOrderLookupMatch[] | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [checkingInTicketId, setCheckingInTicketId] = useState<string | null>(null);

  const [history, setHistory] = useState<IssuedTicketRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (scanLoopRef.current !== null) {
      window.clearInterval(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const loadRole = useCallback(async () => {
    if (!user) {
      setAuthStatus(null);
      return;
    }
    setCheckingRole(true);
    setAuthError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Unable to acquire staff session token.');
      const status = await fetchAdminBackendStatus(token);
      setAuthStatus(status);
    } catch (err) {
      setAuthStatus(null);
      setAuthError(err instanceof Error ? err.message : 'Unable to verify staff authorization.');
    } finally {
      setCheckingRole(false);
    }
  }, [getIdToken, user]);

  useEffect(() => {
    void loadRole();
  }, [loadRole]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Staff session expired.');
      const list = await fetchGateRecentCheckInsApi(token);
      setHistory(list);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to load check-in history.');
    } finally {
      setHistoryLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    if (authStatus?.authorized && activeTab === 'history') {
      void loadHistory();
    }
  }, [activeTab, authStatus?.authorized, loadHistory]);

  const handleVerifyQr = useCallback(
    async (rawToken: string, checkIn: boolean) => {
      const clean = rawToken.trim();
      if (!clean) return;
      setQrBusy(true);
      setScanResult(null);
      try {
        const token = await getIdToken();
        if (!token) throw new Error('Staff session expired. Please sign in again.');
        const result = await verifyTicketQrCode(token, { qrToken: clean, checkIn });
        setScanResult(result);
        if (result.ok && result.action === 'checked_in') {
          setQrInput('');
          if (activeTab === 'history') void loadHistory();
        }
      } catch (err) {
        setScanResult({
          ok: false,
          error: err instanceof Error ? err.message : 'Verification request failed.',
        });
      } finally {
        setQrBusy(false);
      }
    },
    [activeTab, getIdToken, loadHistory]
  );

  const startCameraScanner = async () => {
    setCameraMessage(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraMessage('Camera access is not supported on this browser. Enter the QR code token manually.');
      return;
    }
    if (!window.BarcodeDetector) {
      setCameraMessage(
        'Live QR decoding requires Chrome/Edge on Android with BarcodeDetector support. Paste or enter the ticket QR code below.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      let busy = false;
      scanLoopRef.current = window.setInterval(async () => {
        if (busy || !videoRef.current || videoRef.current.readyState < 2) return;
        busy = true;
        try {
          const codes = await detector.detect(videoRef.current);
          const value = codes.find((c) => typeof c.rawValue === 'string' && c.rawValue.trim())?.rawValue;
          if (value) {
            stopCamera();
            setQrInput(value.trim());
            await handleVerifyQr(value.trim(), false);
          }
        } catch {
          // Ignore intermittent decode frame errors
        } finally {
          busy = false;
        }
      }, 450);
    } catch {
      stopCamera();
      setCameraMessage('Camera permission denied or unavailable. Use manual QR token entry below.');
    }
  };

  const handlePhoneLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneBusy(true);
    setPhoneError(null);
    setPhoneMatches(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Staff session expired. Please sign in again.');
      const matches = await lookupGateBookingsByPhoneApi(token, phoneQuery);
      setPhoneMatches(matches);
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Unable to look up bookings.');
    } finally {
      setPhoneBusy(false);
    }
  };

  const handleCheckInTicketId = async (ticketId: string) => {
    setCheckingInTicketId(ticketId);
    setScanResult(null);
    setPhoneError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Staff session expired. Please sign in again.');
      const result = await checkInGateTicketByIdApi(token, ticketId);
      setScanResult(result);
      if (result.ok && result.ticket) {
        setPhoneMatches((prev) =>
          prev
            ? prev.map((match) => ({
                ...match,
                tickets: match.tickets.map((t) =>
                  t.id === ticketId ? result.ticket! : t
                ),
              }))
            : prev
        );
      } else if (!result.ok && result.ticket) {
        setPhoneMatches((prev) =>
          prev
            ? prev.map((match) => ({
                ...match,
                tickets: match.tickets.map((t) =>
                  t.id === ticketId ? result.ticket! : t
                ),
              }))
            : prev
        );
      }
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Ticket check-in failed.');
    } finally {
      setCheckingInTicketId(null);
    }
  };

  if (authLoading || checkingRole) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0A0A0A] px-6 text-[#F5F5F5]">
        <p className="font-mono text-xs tracking-[0.16em] text-[#999999] uppercase">
          Verifying staff session...
        </p>
      </div>
    );
  }

  if (!user || !authStatus?.authorized) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#0A0A0A] px-6 py-12 text-[#F5F5F5]">
        <div className="w-full max-w-md rounded-xl border border-[#262626] bg-[#0D0D0D] p-7">
          <p className="font-mono text-[10px] tracking-[0.2em] text-[#999999] uppercase">
            tktverif.chenabmedia.in
          </p>
          <h1 className="mt-2 font-display text-2xl font-medium tracking-tight text-[#F5F5F5]">
            Gate Verification Portal
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#999999]">
            Authorized CHENAB Media staff only. Sign in to scan ticket QR codes, look up bookings, and record single-entry check-ins.
          </p>

          {authError || (user && authStatus && !authStatus.authorized) ? (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-[#444444] bg-[#161616] p-3.5 text-xs text-[#F5F5F5]"
            >
              {authError || 'This account is not authorized for gate verification.'}
            </div>
          ) : null}

          <div className="mt-6 flex flex-col gap-3">
            {!user ? (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="min-h-[46px] w-full rounded-lg bg-[#F5F5F5] px-5 py-3 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90"
              >
                Staff Sign In with Google
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border border-[#333333] bg-[#141414] px-5 py-3 text-xs font-semibold tracking-[0.14em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5]"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign Out ({user.email})</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#F5F5F5]">
      <header className="sticky top-0 z-20 border-b border-[#222222] bg-[#0A0A0A] px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[10px] tracking-[0.18em] text-[#999999] uppercase">
              CHENAB · Gate Portal
            </p>
            <p className="truncate text-xs text-[#CCCCCC]">
              {authStatus.email} ({authStatus.role})
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              void signOutUser();
            }}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-[#2C2C2C] px-3 py-1.5 font-mono text-[10px] uppercase text-[#CCCCCC] hover:border-[#F5F5F5] hover:text-[#F5F5F5]"
          >
            <LogOut className="h-3 w-3" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:px-6">
        <nav aria-label="Gate verification modes" className="grid grid-cols-3 gap-2">
          {(
            [
              { id: 'scan', label: 'QR Scan', icon: QrCode },
              { id: 'phone', label: 'Phone Lookup', icon: Phone },
              { id: 'history', label: 'History', icon: History },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id !== 'scan') stopCamera();
                  setActiveTab(item.id);
                }}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2 py-2 font-mono text-[11px] uppercase transition-colors ${
                  active
                    ? 'border-[#F5F5F5] bg-[#F5F5F5] font-semibold text-[#0A0A0A]'
                    : 'border-[#262626] bg-[#0D0D0D] text-[#999999] hover:border-[#444444] hover:text-[#F5F5F5]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {scanResult ? (
          <div
            role={scanResult.ok ? 'status' : 'alert'}
            className={`rounded-xl border p-4 ${
              scanResult.ok
                ? 'border-[#F5F5F5] bg-[#141414]'
                : 'border-[#555555] bg-[#181818]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {scanResult.ok ? (
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#F5F5F5]" aria-hidden="true" />
              ) : (
                <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#F5F5F5]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[11px] font-semibold tracking-[0.12em] uppercase text-[#F5F5F5]">
                  {scanResult.ok
                    ? scanResult.action === 'checked_in'
                      ? 'Entry Granted — Checked In'
                      : 'Valid Ticket — Not Checked In Yet'
                    : scanResult.code || 'Entry Rejected'}
                </p>
                {scanResult.error ? (
                  <p className="mt-1 text-xs leading-relaxed text-[#DDDDDD]">{scanResult.error}</p>
                ) : null}
                {scanResult.ticket ? (
                  <div className="mt-2.5 space-y-1 border-t border-[#2A2A2A] pt-2.5 text-xs text-[#CCCCCC]">
                    <p className="font-medium text-[#F5F5F5]">
                      {scanResult.ticket.attendeeName} · {scanResult.ticket.categoryName} (Pass #{scanResult.ticket.seatNumber})
                    </p>
                    <p className="font-mono text-[11px] text-[#999999]">
                      Ticket: {scanResult.ticket.id} · Order: {scanResult.ticket.orderReferenceId}
                    </p>
                    <p className="font-mono text-[10px] uppercase text-[#AAAAAA]">
                      Status: {scanResult.ticket.status}
                      {scanResult.ticket.checkedInAt
                        ? ` · ${new Date(scanResult.ticket.checkedInAt).toLocaleString()}`
                        : ''}
                    </p>
                  </div>
                ) : null}
                {scanResult.ok && scanResult.action === 'verified' && scanResult.ticket ? (
                  <button
                    type="button"
                    disabled={checkingInTicketId === scanResult.ticket.id}
                    onClick={() => void handleCheckInTicketId(scanResult.ticket!.id)}
                    className="mt-3 min-h-[42px] w-full rounded-lg bg-[#F5F5F5] px-4 py-2 font-mono text-[11px] font-semibold tracking-[0.1em] text-[#0A0A0A] uppercase disabled:opacity-50"
                  >
                    {checkingInTicketId === scanResult.ticket.id
                      ? 'Checking In...'
                      : 'Confirm Entry & Check In'}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === 'scan' ? (
          <section className="space-y-4 rounded-xl border border-[#242424] bg-[#0D0D0D] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="font-display text-xl font-medium text-[#F5F5F5]">
                Scan Ticket QR
              </h1>
              {cameraActive ? (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="min-h-[38px] rounded-lg border border-[#3A3A3A] bg-[#161616] px-3.5 py-1.5 font-mono text-[10px] uppercase text-[#F5F5F5]"
                >
                  Stop Camera
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startCameraScanner()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#3A3A3A] bg-[#161616] px-3.5 py-1.5 font-mono text-[10px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
                >
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Camera</span>
                </button>
              )}
            </div>

            {cameraMessage ? (
              <p className="rounded-lg border border-[#2E2E2E] bg-[#121212] p-3 text-xs text-[#CCCCCC]">
                {cameraMessage}
              </p>
            ) : null}

            <div className={cameraActive ? 'overflow-hidden rounded-lg border border-[#333333] bg-[#000000]' : 'hidden'}>
              <video
                ref={videoRef}
                playsInline
                muted
                className="aspect-square w-full object-cover"
              />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleVerifyQr(qrInput, true);
              }}
              className="space-y-3 border-t border-[#1E1E1E] pt-4"
            >
              <label
                htmlFor="gate-qr-token"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
              >
                Manual QR Token Entry
              </label>
              <input
                id="gate-qr-token"
                type="text"
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                placeholder="chn_tkt_..."
                autoComplete="off"
                className="h-12 w-full rounded-lg border border-[#2C2C2C] bg-[#0A0A0A] px-3.5 font-mono text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={qrBusy || !qrInput.trim()}
                  onClick={() => void handleVerifyQr(qrInput, false)}
                  className="min-h-[44px] rounded-lg border border-[#333333] bg-[#141414] px-4 py-2 font-mono text-[11px] uppercase text-[#F5F5F5] disabled:opacity-40"
                >
                  Inspect Only
                </button>
                <button
                  type="submit"
                  disabled={qrBusy || !qrInput.trim()}
                  className="min-h-[44px] rounded-lg bg-[#F5F5F5] px-4 py-2 font-mono text-[11px] font-semibold uppercase text-[#0A0A0A] disabled:opacity-40"
                >
                  {qrBusy ? 'Checking...' : 'Verify & Check In'}
                </button>
              </div>
            </form>
          </section>
        ) : activeTab === 'phone' ? (
          <section className="space-y-4 rounded-xl border border-[#242424] bg-[#0D0D0D] p-5">
            <div>
              <h1 className="font-display text-xl font-medium text-[#F5F5F5]">
                Mobile-Number Booking Lookup
              </h1>
              <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-[#2F2F2F] bg-[#121212] p-3 text-xs text-[#CCCCCC]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#F5F5F5]" aria-hidden="true" />
                <span>
                  Mobile lookup alone never grants entry. Always verify identity, select the individual pass below, or scan its QR code.
                </span>
              </div>
            </div>

            <form onSubmit={handlePhoneLookup} className="flex flex-col gap-2 sm:flex-row">
              <label htmlFor="gate-phone-input" className="sr-only">
                Attendee mobile number
              </label>
              <input
                id="gate-phone-input"
                type="tel"
                value={phoneQuery}
                onChange={(e) => setPhoneQuery(e.target.value)}
                placeholder="Enter 10-digit mobile number"
                className="h-12 flex-1 rounded-lg border border-[#2C2C2C] bg-[#0A0A0A] px-3.5 font-mono text-sm text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
              />
              <button
                type="submit"
                disabled={phoneBusy || phoneQuery.trim().length < 7}
                className="min-h-[48px] shrink-0 rounded-lg bg-[#F5F5F5] px-5 py-2 font-mono text-[11px] font-semibold uppercase text-[#0A0A0A] disabled:opacity-40"
              >
                {phoneBusy ? 'Searching...' : 'Look Up'}
              </button>
            </form>

            {phoneError ? (
              <p role="alert" className="rounded-lg border border-[#444444] bg-[#161616] p-3 text-xs text-[#F5F5F5]">
                {phoneError}
              </p>
            ) : null}

            {phoneMatches ? (
              phoneMatches.length === 0 ? (
                <p className="rounded-lg border border-[#222222] bg-[#0A0A0A] p-6 text-center text-xs text-[#999999]">
                  No bookings matched that mobile number.
                </p>
              ) : (
                <div className="space-y-3">
                  {phoneMatches.map((match) => (
                    <article
                      key={match.orderId}
                      className="rounded-lg border border-[#2A2A2A] bg-[#0A0A0A] p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-display text-base font-medium text-[#F5F5F5]">
                            {match.attendeeName}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-[#999999]">
                            {match.referenceId} · {match.eventTitle} · {match.categoryName} × {match.quantity}
                          </p>
                        </div>
                        <span className="rounded-md border border-[#333333] px-2 py-0.5 font-mono text-[10px] uppercase text-[#CCCCCC]">
                          {match.orderStatus}
                        </span>
                      </div>

                      {match.tickets.length === 0 ? (
                        <p className="mt-3 border-t border-[#1E1E1E] pt-3 text-xs text-[#888888]">
                          No issued passes found for this booking (payment status: {match.paymentStatus}).
                        </p>
                      ) : (
                        <div className="mt-3 space-y-2 border-t border-[#1E1E1E] pt-3">
                          {match.tickets.map((t) => {
                            const canCheckIn = t.status === 'valid';
                            return (
                              <div
                                key={t.id}
                                className="flex flex-col gap-2.5 rounded-lg border border-[#222222] bg-[#101010] p-3 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <p className="font-mono text-xs font-medium text-[#F5F5F5]">
                                      Pass #{t.seatNumber} · {t.id}
                                    </p>
                                    <span
                                      className={`rounded-md border px-2 py-0.5 font-mono text-[9px] font-semibold uppercase ${TICKET_STATUS_STYLE[t.status] || ''}`}
                                    >
                                      {t.status.replace('_', ' ')}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-[11px] text-[#999999]">
                                    {t.categoryName}
                                    {t.checkedInAt
                                      ? ` · Checked in ${new Date(t.checkedInAt).toLocaleString()}`
                                      : ''}
                                  </p>
                                </div>
                                {canCheckIn ? (
                                  <button
                                    type="button"
                                    disabled={checkingInTicketId === t.id}
                                    onClick={() => void handleCheckInTicketId(t.id)}
                                    className="min-h-[40px] shrink-0 rounded-lg bg-[#F5F5F5] px-4 py-2 font-mono text-[10px] font-semibold uppercase text-[#0A0A0A] disabled:opacity-50"
                                  >
                                    {checkingInTicketId === t.id ? 'Checking In...' : 'Check In Pass'}
                                  </button>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )
            ) : null}
          </section>
        ) : (
          <section className="space-y-4 rounded-xl border border-[#242424] bg-[#0D0D0D] p-5">
            <div className="flex items-center justify-between gap-2">
              <h1 className="font-display text-xl font-medium text-[#F5F5F5]">
                Check-In History
              </h1>
              <button
                type="button"
                disabled={historyLoading}
                onClick={() => void loadHistory()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#2E2E2E] px-3 py-1.5 font-mono text-[10px] uppercase text-[#CCCCCC] hover:border-[#F5F5F5] hover:text-[#F5F5F5] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${historyLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>

            {historyError ? (
              <p role="alert" className="rounded-lg border border-[#444444] bg-[#161616] p-3 text-xs text-[#F5F5F5]">
                {historyError}
              </p>
            ) : null}

            {historyLoading && history.length === 0 ? (
              <p className="py-8 text-center font-mono text-xs text-[#999999]">
                Loading check-in history...
              </p>
            ) : history.length === 0 ? (
              <p className="rounded-lg border border-[#222222] bg-[#0A0A0A] p-8 text-center text-xs text-[#999999]">
                No tickets have been checked in yet.
              </p>
            ) : (
              <div className="space-y-2">
                {history.map((t) => (
                  <article
                    key={t.id}
                    className="rounded-lg border border-[#222222] bg-[#0A0A0A] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-display text-sm font-medium text-[#F5F5F5]">
                        {t.attendeeName}
                      </p>
                      <span className="font-mono text-[10px] text-[#999999]">
                        {t.checkedInAt ? new Date(t.checkedInAt).toLocaleString() : ''}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[10px] text-[#888888]">
                      {t.id} · {t.categoryName} · Pass #{t.seatNumber} · Order {t.orderReferenceId}
                    </p>
                    {t.checkedInBy ? (
                      <p className="mt-0.5 font-mono text-[10px] text-[#777777]">
                        Verified by: {t.checkedInBy}
                      </p>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
