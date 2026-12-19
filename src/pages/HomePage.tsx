import { useState } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { ArtistModal } from '../components/ArtistModal';
import { MediaFrame } from '../components/MediaFrame';
import { ReleaseModal } from '../components/ReleaseModal';
import { useCms } from '../lib/cmsContext';
import { getCombinedDisplayEvents } from '../lib/cmsShowHelpers';
import { buildImageKitSrcSet, buildOptimizedImageUrl, isSafeImageUrl } from '../lib/imagekit';
import { Link } from '../lib/router';
import type { ArtistProfile, ReleaseItem } from '../types/domain';

export function HomePage() {
  const { cms } = useCms();
  const [selectedRelease, setSelectedRelease] = useState<ReleaseItem | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<ArtistProfile | null>(null);

  const featuredReleases = cms.releases.slice(0, 3);
  const featuredArtists = cms.artists.slice(0, 6);
  const hc = cms.homepageContent;
  const heroImageUrl = isSafeImageUrl(cms.homepageHero.imageUrl)
    ? buildOptimizedImageUrl(cms.homepageHero.imageUrl, { width: 1920, quality: 'auto', format: 'auto' })
    : '';
  const heroSrcSet = buildImageKitSrcSet(cms.homepageHero.imageUrl, [640, 1280, 1920]);
  const displayEvents = getCombinedDisplayEvents(cms);
  const eventShowcasePoster = cms.ticketedEvent?.posterImage || displayEvents[0]?.posterImage;

  return (
    <>
      {/* 1. Hero */}
      <section
        className={`relative flex items-end border-b border-[#222222] bg-[#0A0A0A] ${
          heroImageUrl ? 'min-h-[calc(100vh-4rem)]' : 'min-h-[58vh] sm:min-h-[66vh]'
        }`}
      >
        {heroImageUrl ? (
          <div className="absolute inset-0">
            <img
              src={heroImageUrl}
              srcSet={heroSrcSet}
              sizes="100vw"
              alt={cms.homepageHero.alt || 'CHENAB Media'}
              loading="eager"
              decoding="sync"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover object-center opacity-50"
            />
            <div aria-hidden="true" className="absolute inset-0 bg-[#0A0A0A]/50" />
          </div>
        ) : null}

        <div className="relative z-10 mx-auto w-full max-w-[1360px] px-6 pb-16 pt-28 sm:pb-24 lg:px-10 lg:pb-28">
          <p className="font-mono text-[11px] tracking-[0.16em] text-[#B3B3B3] uppercase sm:text-xs">
            {hc?.kicker?.trim() || 'Chenab Valley · Jammu & Kashmir'}
          </p>

          <h1 className="mt-5 max-w-4xl font-display text-5xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-6xl lg:text-[72px] lg:leading-[1.0]">
            {hc?.headline?.trim() || 'CHENAB MEDIA'}
          </h1>

          <p className="mt-6 max-w-xl text-base leading-relaxed text-[#CCCCCC] sm:text-lg">
            {hc?.subtitle?.trim() ||
              'Independent record label and music company working across recorded music and live events.'}
          </p>

          <div className="mt-10 flex flex-wrap items-center gap-4">
            <Link
              href="/music"
              className="inline-flex min-h-[46px] items-center gap-2.5 bg-[#F5F5F5] px-7 py-3 text-xs font-semibold tracking-[0.16em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity duration-150 hover:opacity-90"
            >
              <span>{hc?.primaryCtaLabel?.trim() || 'Music Catalogue'}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>

            <Link
              href="/submit-demo"
              className="inline-flex min-h-[46px] items-center gap-2.5 border border-[#3A3A3A] bg-[#0A0A0A] px-7 py-3 text-xs font-medium tracking-[0.16em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-colors duration-150 hover:border-[#F5F5F5]"
            >
              <span>{hc?.secondaryCtaLabel?.trim() || 'Submit Demo'}</span>
            </Link>
          </div>
        </div>
      </section>

      {/* 2. Featured Releases */}
      <section className="border-b border-[#222222] bg-[#0A0A0A]">
        <div className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
          <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-mono text-xs tracking-[0.18em] text-[#888888] uppercase">
                01 · Releases
              </p>
              <h2 className="mt-2 font-display text-3xl font-medium tracking-[-0.02em] text-[#F5F5F5] sm:text-4xl">
                Recent Releases
              </h2>
            </div>
            <Link
              href="/music"
              className="inline-flex items-center gap-2 text-xs font-medium tracking-[0.16em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-75"
            >
              <span>All Releases</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          {featuredReleases.length > 0 ? (
            <div className="mt-10 grid grid-cols-1 gap-10 md:grid-cols-3">
              {featuredReleases.map((release) => (
                <article key={release.id} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => setSelectedRelease(release)}
                    aria-label={`Inspect ${release.title}`}
                    className="block w-full text-left"
                  >
                    <MediaFrame
                      src={release.coverImage}
                      alt={`${release.title} cover artwork`}
                      plateVariant={release.artworkPlate}
                      plateLabel={release.catalogNumber}
                      plateSublabel={release.releaseType}
                    />
                  </button>

                  <div className="mt-4 flex items-center justify-between font-mono text-[11px] tabular-nums text-[#888888]">
                    <span>
                      {release.catalogNumber} · {release.releaseType}
                    </span>
                    <span>{release.releaseDate}</span>
                  </div>

                  <h3 className="mt-2 font-display text-lg font-medium text-[#F5F5F5]">
                    <button
                      type="button"
                      onClick={() => setSelectedRelease(release)}
                      className="text-left transition-opacity hover:opacity-80"
                    >
                      {release.title}
                    </button>
                  </h3>

                  <p className="mt-1 text-sm text-[#999999]">{release.artistName}</p>

                  <div className="mt-4 flex items-center gap-5 border-t border-[#1A1A1A] pt-3.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedRelease(release)}
                      className="font-medium tracking-[0.12em] text-[#F5F5F5] uppercase transition-opacity hover:opacity-75"
                    >
                      Details
                    </button>
                    {release.streamingUrl ? (
                      <a
                        href={release.streamingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#999999] transition-colors hover:text-[#F5F5F5]"
                      >
                        <span>{release.streamingLabel || 'Listen'}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="mt-10 border-t border-[#1E1E1E] pt-8">
              <p className="font-display text-lg font-medium text-[#F5F5F5]">
                No releases published yet.
              </p>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#888888]">
                Singles, EPs, and albums will appear here as they are released.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* 3. Artists */}
      <section className="border-b border-[#222222] bg-[#0A0A0A]">
        <div className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
          <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-mono text-xs tracking-[0.18em] text-[#888888] uppercase">
                02 · Artists
              </p>
              <h2 className="mt-2 font-display text-3xl font-medium tracking-[-0.02em] text-[#F5F5F5] sm:text-4xl">
                Roster
              </h2>
            </div>
            <Link
              href="/artists"
              className="inline-flex items-center gap-2 text-xs font-medium tracking-[0.16em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-75"
            >
              <span>All Artists</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          {featuredArtists.length > 0 ? (
            <div className="mt-10 grid grid-cols-1 gap-10 md:grid-cols-3">
              {featuredArtists.map((artist) => (
                <article key={artist.id} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => setSelectedArtist(artist)}
                    aria-label={`View profile for ${artist.name}`}
                    className="block w-full text-left"
                  >
                    <MediaFrame
                      src={artist.portraitImage}
                      alt={`${artist.name} portrait`}
                      aspectClass="aspect-square"
                      plateVariant={artist.portraitPlate}
                      plateLabel={artist.name}
                      plateSublabel={artist.discipline}
                    />
                  </button>

                  <div className="mt-4 flex items-baseline justify-between gap-4">
                    <h3 className="font-display text-lg font-medium text-[#F5F5F5]">
                      <button
                        type="button"
                        onClick={() => setSelectedArtist(artist)}
                        className="text-left transition-opacity hover:opacity-80"
                      >
                        {artist.name}
                      </button>
                    </h3>
                    <button
                      type="button"
                      onClick={() => setSelectedArtist(artist)}
                      className="font-mono text-[11px] tracking-[0.12em] text-[#999999] uppercase transition-colors hover:text-[#F5F5F5]"
                    >
                      Profile
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-[#888888]">
                    {artist.discipline} · {artist.origin}
                  </p>
                </article>
              ))}
            </div>
          ) : (
            <div className="mt-10 border-t border-[#1E1E1E] pt-8">
              <p className="font-display text-lg font-medium text-[#F5F5F5]">
                No artists published yet.
              </p>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#888888]">
                Artist profiles and releases will be listed here when announced.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* 4. About CHENAB */}
      <section className="border-b border-[#222222] bg-[#0D0D0D]">
        <div className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5">
              <p className="font-mono text-xs tracking-[0.18em] text-[#888888] uppercase">
                03 · Label
              </p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-[-0.025em] text-[#F5F5F5] sm:text-4xl lg:leading-[1.08]">
                {hc?.aboutHeading?.trim() || 'Jammu & Kashmir'}
              </h2>
            </div>

            <div className="lg:col-span-7 lg:pl-8">
              <p className="max-w-2xl text-lg leading-relaxed text-[#E5E5E5]">
                {hc?.aboutLead?.trim() ||
                  'CHENAB Media is an independent music company releasing music and producing live events from the Chenab Valley.'}
              </p>
              <p className="mt-5 max-w-2xl text-sm leading-relaxed text-[#999999]">
                {hc?.aboutBody?.trim() ||
                  'We work directly with artists from early demos through mastering, distribution, visuals, and live performance.'}
              </p>

              <div className="mt-8 border-t border-[#222222] pt-6">
                <Link
                  href="/about"
                  className="inline-flex items-center gap-2.5 text-xs font-semibold tracking-[0.16em] text-[#F5F5F5] uppercase transition-opacity hover:opacity-75"
                >
                  <span>About CHENAB</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Upcoming Events */}
      <section className="border-b border-[#222222] bg-[#0A0A0A]">
        <div className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
          <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-mono text-xs tracking-[0.18em] text-[#888888] uppercase">
                04 · Live
              </p>
              <h2 className="mt-2 font-display text-3xl font-medium tracking-[-0.02em] text-[#F5F5F5] sm:text-4xl">
                Upcoming Events
              </h2>
            </div>
            <Link
              href="/events"
              className="inline-flex items-center gap-2 text-xs font-medium tracking-[0.16em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-75"
            >
              <span>All Events</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          {displayEvents.length > 0 ? (
            <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
              <div className="lg:col-span-4">
                <MediaFrame
                  src={eventShowcasePoster}
                  alt={`${cms.ticketedEvent?.title || displayEvents[0].title} event poster`}
                  aspectClass="aspect-[3/4]"
                  plateLabel={cms.ticketedEvent?.title || displayEvents[0].title}
                  plateSublabel="Event Poster"
                  className="lg:h-full"
                />
              </div>

              <div className="lg:col-span-8">
                <div className="divide-y divide-[#222222] border-t border-b border-[#222222]">
                  {displayEvents.map((eventItem) => (
                    <article
                      key={eventItem.id}
                      className="grid grid-cols-1 gap-4 py-7 sm:grid-cols-12 sm:items-center"
                    >
                      <div className="sm:col-span-4">
                        <p className="font-mono text-xs text-[#F5F5F5]">{eventItem.date}</p>
                        <p className="mt-1 font-mono text-xs text-[#888888]">{eventItem.time}</p>
                      </div>
                      <div className="sm:col-span-5">
                        <h3 className="font-display text-lg font-medium text-[#F5F5F5]">
                          {eventItem.title}
                        </h3>
                        <p className="mt-1 text-sm text-[#999999]">
                          {eventItem.venue} · {eventItem.city}
                        </p>
                        <p className="mt-1.5 font-mono text-[11px] text-[#777777]">
                          {eventItem.status}
                        </p>
                      </div>
                      <div className="sm:col-span-3 sm:text-right">
                        <Link
                          href={eventItem.ticketPath}
                          className="inline-flex min-h-[40px] items-center justify-center border border-[#2E2E2E] px-4 py-2 text-[11px] font-medium tracking-[0.14em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-colors hover:border-[#F5F5F5]"
                        >
                          Tickets
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-10 border-t border-[#1E1E1E] pt-8">
              <p className="font-display text-lg font-medium text-[#F5F5F5]">
                No upcoming shows scheduled.
              </p>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#888888]">
                Live dates and{' '}
                <Link
                  href="/ticket"
                  className="text-[#CCCCCC] underline decoration-[#444444] underline-offset-4 hover:text-[#F5F5F5]"
                >
                  tickets
                </Link>{' '}
                appear here prior to each event.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* 6. Demo Submission CTA */}
      <section className="bg-[#0A0A0A]">
        <div className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
          <div className="grid grid-cols-1 gap-8 border-t border-[#222222] pt-12 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-8">
              <p className="font-mono text-xs tracking-[0.18em] text-[#888888] uppercase">
                05 · Submissions
              </p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-[-0.025em] text-[#F5F5F5] sm:text-4xl">
                {hc?.demoHeading?.trim() || 'Send a Demo'}
              </h2>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-[#999999]">
                {hc?.demoBody?.trim() ||
                  'Share unreleased tracks via private streaming links for A&R review.'}
              </p>
            </div>

            <div className="lg:col-span-4 lg:text-right">
              <Link
                href="/submit-demo"
                className="inline-flex min-h-[48px] items-center gap-2.5 bg-[#F5F5F5] px-8 py-3.5 text-xs font-semibold tracking-[0.16em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity duration-150 hover:opacity-90"
              >
                <span>Submit Demo</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <ReleaseModal release={selectedRelease} onClose={() => setSelectedRelease(null)} />
      <ArtistModal
        artist={selectedArtist}
        releases={cms.releases}
        onClose={() => setSelectedArtist(null)}
      />
    </>
  );
}
