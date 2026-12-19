import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { MediaFrame } from '../components/MediaFrame';
import { PageHeader } from '../components/PageHeader';
import { useCms } from '../lib/cmsContext';
import { getCombinedDisplayEvents } from '../lib/cmsShowHelpers';
import { Link } from '../lib/router';
import type { EventStatus } from '../types/domain';

const STATUS_FILTERS: Array<'All' | EventStatus> = [
  'All',
  'Tickets Live',
  'Tickets Pending',
  'Announced',
];

export function EventsPage() {
  const { cms } = useCms();
  const [statusFilter, setStatusFilter] = useState<'All' | EventStatus>('All');

  const displayEvents = getCombinedDisplayEvents(cms);
  const featuredEvent = displayEvents[0];
  const visibleEvents =
    statusFilter === 'All'
      ? displayEvents
      : displayEvents.filter((eventItem) => eventItem.status === statusFilter);

  return (
    <>
      <PageHeader
        kicker="Live"
        title="Events"
        description="Concerts, showcases, and listening sessions presented by CHENAB Media."
        meta={
          displayEvents.length > 0
            ? `${displayEvents.length} scheduled ${displayEvents.length === 1 ? 'event' : 'events'}`
            : 'No upcoming shows scheduled'
        }
      />

      <section className="mx-auto max-w-[1360px] px-6 py-14 lg:px-10 lg:py-20">
        {/* Highlighted Showcase Layout */}
        {featuredEvent ? (
          <div className="grid grid-cols-1 gap-10 border-b border-[#222222] pb-14 lg:grid-cols-12 lg:items-stretch">
            <div className="lg:col-span-4">
              <MediaFrame
                src={featuredEvent.posterImage || cms.ticketedEvent.posterImage}
                alt={`${featuredEvent.title} poster`}
                aspectClass="aspect-[3/4]"
                plateLabel={featuredEvent.title}
                plateSublabel="Event Poster"
                className="lg:h-full"
              />
            </div>

            <div className="flex flex-col justify-between lg:col-span-8 lg:pl-4">
              <div>
                <p className="font-mono text-xs tracking-[0.16em] text-[#888888] uppercase">
                  Next Show
                </p>
                <h2 className="mt-3 font-display text-3xl font-medium tracking-[-0.02em] text-[#F5F5F5]">
                  {featuredEvent.title}
                </h2>
                {featuredEvent.description ? (
                  <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[#CCCCCC]">
                    {featuredEvent.description}
                  </p>
                ) : null}

                <dl className="mt-8 grid grid-cols-1 gap-6 border-t border-[#222222] pt-6 sm:grid-cols-3">
                  <div>
                    <dt className="font-mono text-[11px] tracking-[0.14em] text-[#777777] uppercase">
                      Date &amp; Time
                    </dt>
                    <dd className="mt-1.5 text-sm text-[#F5F5F5]">{featuredEvent.date}</dd>
                    <dd className="text-xs text-[#999999]">{featuredEvent.time}</dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[11px] tracking-[0.14em] text-[#777777] uppercase">
                      Venue
                    </dt>
                    <dd className="mt-1.5 text-sm text-[#F5F5F5]">{featuredEvent.venue}</dd>
                    <dd className="text-xs text-[#999999]">{featuredEvent.city}</dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[11px] tracking-[0.14em] text-[#777777] uppercase">
                      Lineup
                    </dt>
                    <dd className="mt-1.5 text-sm text-[#CCCCCC]">{featuredEvent.lineupNote}</dd>
                  </div>
                </dl>
              </div>

              <div className="mt-10 flex flex-wrap items-center gap-4 border-t border-[#222222] pt-6">
                <Link
                  href="/ticket"
                  className="inline-flex min-h-[46px] items-center gap-2 bg-[#F5F5F5] px-6 py-3 text-xs font-semibold tracking-[0.15em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
                >
                  <span>Tickets</span>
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
        ) : null}

        {/* Full Schedule Filter + List */}
        <div className={featuredEvent ? 'mt-14' : ''}>
          <div className="flex flex-col gap-4 border-b border-[#222222] pb-6 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="font-display text-2xl font-medium text-[#F5F5F5]">Schedule</h2>
            <div
              role="group"
              aria-label="Filter events by status"
              className="inline-flex flex-wrap items-center gap-1 border border-[#222222] bg-[#0F0F0F] p-1"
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

          {visibleEvents.length > 0 ? (
            <div className="divide-y divide-[#222222] border-b border-[#222222]">
              {visibleEvents.map((eventItem) => (
                <article
                  key={eventItem.id}
                  className="grid grid-cols-1 gap-4 py-7 md:grid-cols-12 md:items-center"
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
                    {eventItem.lineupNote ? (
                      <p className="mt-2 text-xs text-[#888888]">{eventItem.lineupNote}</p>
                    ) : null}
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
          ) : displayEvents.length === 0 ? (
            <div className="pt-10">
              <p className="font-display text-xl font-medium text-[#F5F5F5]">
                No upcoming events scheduled.
              </p>
              <p className="mt-2 max-w-lg text-sm leading-relaxed text-[#888888]">
                Show dates and ticket releases will be posted here as events are announced.
              </p>
            </div>
          ) : (
            <div className="mt-10 border border-[#222222] bg-[#0E0E0E] p-12 text-center">
              <p className="font-display text-lg text-[#F5F5F5]">
                No events match &ldquo;{statusFilter}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setStatusFilter('All')}
                className="mt-5 border border-[#2E2E2E] px-5 py-2.5 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5]"
              >
                Show All Events
              </button>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
