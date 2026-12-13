import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { MediaFrame } from '../components/MediaFrame';
import { PageHeader } from '../components/PageHeader';
import { MEDIA_ASSETS, SAMPLE_EVENTS } from '../data/sampleCatalog';
import { Link } from '../lib/router';
import type { EventStatus } from '../types/domain';

const STATUS_FILTERS: Array<'All' | EventStatus> = ['All', 'Tickets Pending', 'Announced'];

export function EventsPage() {
  const [statusFilter, setStatusFilter] = useState<'All' | EventStatus>('All');

  const visibleEvents =
    statusFilter === 'All'
      ? SAMPLE_EVENTS
      : SAMPLE_EVENTS.filter((eventItem) => eventItem.status === statusFilter);

  return (
    <>
      <PageHeader
        kicker="Live Programme"
        title="Events"
        description="Independent hip-hop showcases, intimate listening rooms, and live cultural gatherings organised by CHENAB Media."
        meta="Sample event listings · Official dates and Razorpay online ticketing publish on /ticket"
      />

      <section className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
        {/* Highlighted Showcase Layout */}
        <div className="grid grid-cols-1 gap-10 border border-[#222222] bg-[#0E0E0E] p-6 sm:p-10 lg:grid-cols-12 lg:items-stretch">
          <div className="lg:col-span-4">
            <MediaFrame
              src={MEDIA_ASSETS.eventPosterSession}
              alt="CHENAB underground live showcase poster"
              aspectClass="aspect-[3/4]"
              className="lg:h-full"
            />
          </div>

          <div className="flex flex-col justify-between lg:col-span-8 lg:pl-4">
            <div>
              <p className="font-mono text-xs tracking-[0.16em] text-[#999999] uppercase">
                Featured Programme · Sample Entry
              </p>
              <h2 className="mt-4 font-display text-3xl font-medium tracking-[-0.02em] text-[#F5F5F5]">
                {SAMPLE_EVENTS[0].title}
              </h2>
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[#CCCCCC]">
                {SAMPLE_EVENTS[0].description}
              </p>

              <dl className="mt-8 grid grid-cols-1 gap-6 border-t border-[#222222] pt-6 sm:grid-cols-3">
                <div>
                  <dt className="font-mono text-[11px] tracking-[0.14em] text-[#777777] uppercase">
                    Date &amp; Time
                  </dt>
                  <dd className="mt-1.5 text-sm text-[#F5F5F5]">{SAMPLE_EVENTS[0].date}</dd>
                  <dd className="text-xs text-[#999999]">{SAMPLE_EVENTS[0].time}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[11px] tracking-[0.14em] text-[#777777] uppercase">
                    Venue
                  </dt>
                  <dd className="mt-1.5 text-sm text-[#F5F5F5]">{SAMPLE_EVENTS[0].venue}</dd>
                  <dd className="text-xs text-[#999999]">{SAMPLE_EVENTS[0].city}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[11px] tracking-[0.14em] text-[#777777] uppercase">
                    Lineup
                  </dt>
                  <dd className="mt-1.5 text-sm text-[#CCCCCC]">{SAMPLE_EVENTS[0].lineupNote}</dd>
                </div>
              </dl>
            </div>

            <div className="mt-10 flex flex-wrap items-center gap-4 border-t border-[#222222] pt-6">
              <Link
                href="/ticket"
                className="inline-flex min-h-[46px] items-center gap-2 bg-[#F5F5F5] px-6 py-3 text-xs font-semibold tracking-[0.15em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
              >
                <span>Open Ticketing Page</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                href="/refund-policy"
                className="inline-flex min-h-[46px] items-center border border-[#2E2E2E] px-5 py-3 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-colors hover:border-[#F5F5F5]"
              >
                Refund Policy
              </Link>
            </div>
          </div>
        </div>

        {/* Full Schedule Filter + List */}
        <div className="mt-20">
          <div className="flex flex-col gap-4 border-b border-[#222222] pb-6 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="font-display text-2xl font-medium text-[#F5F5F5]">Event Schedule</h2>
            <div
              role="group"
              aria-label="Filter events by status"
              className="inline-flex items-center gap-1 border border-[#222222] bg-[#0F0F0F] p-1"
            >
              {STATUS_FILTERS.map((status) => {
                const active = statusFilter === status;
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setStatusFilter(status)}
                    aria-pressed={active}
                    className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium tracking-[0.12em] uppercase whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[#F5F5F5] text-[#0A0A0A]'
                        : 'text-[#999999] hover:text-[#F5F5F5]'
                    }`}
                  >
                    {status}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="divide-y divide-[#222222] border-b border-[#222222]">
            {visibleEvents.map((eventItem) => (
              <article
                key={eventItem.id}
                className="grid grid-cols-1 gap-4 py-8 md:grid-cols-12 md:items-center"
              >
                <div className="md:col-span-3">
                  <p className="font-mono text-xs text-[#F5F5F5]">{eventItem.date}</p>
                  <p className="mt-1 font-mono text-xs text-[#888888]">{eventItem.time}</p>
                </div>
                <div className="md:col-span-6">
                  <h3 className="font-display text-xl font-medium text-[#F5F5F5]">
                    {eventItem.title}
                  </h3>
                  <p className="mt-1 text-sm text-[#999999]">
                    {eventItem.venue} · {eventItem.city}
                  </p>
                  <p className="mt-2 text-xs text-[#888888]">{eventItem.lineupNote}</p>
                </div>
                <div className="flex items-center justify-between gap-4 md:col-span-3 md:justify-end">
                  <span className="font-mono text-xs text-[#999999]">{eventItem.status}</span>
                  <Link
                    href={eventItem.ticketPath}
                    className="inline-flex min-h-[40px] items-center border border-[#2E2E2E] px-4 py-2 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-colors hover:border-[#F5F5F5]"
                  >
                    Tickets
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
