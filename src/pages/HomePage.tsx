import { useState } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { ArtistModal } from '../components/ArtistModal';
import { MediaFrame } from '../components/MediaFrame';
import { ReleaseModal } from '../components/ReleaseModal';
import {
  MEDIA_ASSETS,
  SAMPLE_ARTISTS,
  SAMPLE_EVENTS,
  SAMPLE_RELEASES,
} from '../data/sampleCatalog';
import { Link } from '../lib/router';
import type { ArtistProfile, ReleaseItem } from '../types/domain';

export function HomePage() {
  const [selectedRelease, setSelectedRelease] = useState<ReleaseItem | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<ArtistProfile | null>(null);

  const featuredReleases = SAMPLE_RELEASES.slice(0, 3);

  return (
    <>
      {/* 1. Full-Screen Cinematic Hero */}
      <section className="relative flex min-h-[calc(100vh-4rem)] items-end border-b border-[#222222] bg-[#0A0A0A] overflow-hidden">
        <div className="absolute inset-0">
          <img
            src={MEDIA_ASSETS.heroEditorial}
            alt="Monochrome twilight view of the Chenab Valley river gorge and mountains"
            loading="eager"
            decoding="sync"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover object-center opacity-55"
          />
          <div aria-hidden="true" className="absolute inset-0 bg-[#0A0A0A]/55" />
        </div>

        <div className="relative z-10 mx-auto w-full max-w-[1360px] px-6 pb-16 pt-28 sm:pb-24 lg:px-10 lg:pb-28">
          <p className="font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase sm:text-xs sm:tracking-[0.2em]">
            CHENAB VALLEY · JAMMU &amp; KASHMIR
          </p>

          <h1 className="mt-5 max-w-4xl font-display text-5xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-6xl lg:text-[78px] lg:leading-[0.98]">
            INDEPENDENT BY NATURE.
          </h1>

          <p className="mt-6 max-w-xl text-base leading-relaxed text-[#DCDCDC] sm:text-lg">
            An independent music company working across music, culture and creative expression.
          </p>

          <div className="mt-10 flex flex-wrap items-center gap-4">
            <Link
              href="/music"
              className="inline-flex min-h-[46px] items-center gap-2.5 bg-[#F5F5F5] px-7 py-3 text-xs font-semibold tracking-[0.16em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity duration-150 hover:opacity-90"
            >
              <span>EXPLORE MUSIC</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>

            <Link
              href="/submit-demo"
              className="inline-flex min-h-[46px] items-center gap-2.5 border border-[#F5F5F5]/45 bg-[#0A0A0A]/70 px-7 py-3 text-xs font-medium tracking-[0.16em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-colors duration-150 hover:border-[#F5F5F5] hover:bg-[#0A0A0A]"
            >
              <span>SUBMIT A DEMO</span>
            </Link>
          </div>
        </div>
      </section>

      {/* 2. Featured Releases */}
      <section className="border-b border-[#222222] bg-[#0A0A0A]">
        <div className="mx-auto max-w-[1360px] px-6 py-20 lg:px-10 lg:py-28">
          <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-8 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                01. Featured Releases
              </p>
              <h2 className="mt-3 font-display text-3xl font-medium tracking-[-0.02em] text-[#F5F5F5] sm:text-4xl">
                Selected Catalogue
              </h2>
              <p className="mt-2 text-xs text-[#888888]">
                Sample catalogue data shown — official label releases replace these entries upon launch.
              </p>
            </div>
            <Link
              href="/music"
              className="inline-flex items-center gap-2 text-xs font-medium tracking-[0.16em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-75"
            >
              <span>Full Catalogue</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-10 md:grid-cols-3">
            {featuredReleases.map((release) => {
              const hasPhotoCover = Boolean(release.coverImage);
              return (
                <article key={release.id} className="group flex flex-col">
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
                      bleedCrop={hasPhotoCover}
                      imgClassName={hasPhotoCover ? 'group-hover:scale-[1.16]' : ''}
                    />
                  </button>

                  <div className="mt-5 flex items-center justify-between font-mono text-[11px] tabular-nums text-[#888888]">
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
                    <a
                      href={release.streamingUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#999999] transition-colors hover:text-[#F5F5F5]"
                    >
                      <span>{release.streamingLabel}</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. Artists */}
      <section className="border-b border-[#222222] bg-[#0A0A0A]">
        <div className="mx-auto max-w-[1360px] px-6 py-20 lg:px-10 lg:py-28">
          <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-8 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                02. Artists
              </p>
              <h2 className="mt-3 font-display text-3xl font-medium tracking-[-0.02em] text-[#F5F5F5] sm:text-4xl">
                Roster Directory
              </h2>
              <p className="mt-2 text-xs text-[#888888]">
                Placeholder profiles illustrating the official CHENAB artist presentation.
              </p>
            </div>
            <Link
              href="/artists"
              className="inline-flex items-center gap-2 text-xs font-medium tracking-[0.16em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-75"
            >
              <span>All Artists</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-10 md:grid-cols-3">
            {SAMPLE_ARTISTS.map((artist) => (
              <article key={artist.id} className="group flex flex-col">
                <button
                  type="button"
                  onClick={() => setSelectedArtist(artist)}
                  aria-label={`View profile for ${artist.name}`}
                  className="block w-full text-left"
                >
                  <MediaFrame
                    src={artist.portraitImage}
                    alt={`${artist.name} portrait`}
                    aspectClass="aspect-[3/4]"
                    plateVariant={artist.portraitPlate}
                    plateLabel={artist.name}
                    plateSublabel={artist.discipline}
                    imgClassName="group-hover:scale-[1.03]"
                  />
                </button>

                <div className="mt-5 flex items-baseline justify-between gap-4">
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
        </div>
      </section>

      {/* 4. About CHENAB */}
      <section className="border-b border-[#222222] bg-[#0F0F0F]">
        <div className="mx-auto max-w-[1360px] px-6 py-24 lg:px-10 lg:py-32">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5">
              <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                03. About CHENAB
              </p>
              <h2 className="mt-4 font-display text-3xl font-semibold tracking-[-0.025em] text-[#F5F5F5] sm:text-4xl lg:text-[44px] lg:leading-[1.06]">
                BUILT INDEPENDENTLY. DISTRIBUTED GLOBALLY.
              </h2>
            </div>

            <div className="lg:col-span-7 lg:pl-8">
              <p className="max-w-2xl text-lg leading-relaxed text-[#E5E5E5] sm:text-xl">
                CHENAB is an independent music company focused on developing artists, releasing
                music and building creative opportunities beyond geographical boundaries.
              </p>
              <p className="mt-6 max-w-2xl text-sm leading-relaxed text-[#999999]">
                Rooted in the Chenab Valley, Jammu &amp; Kashmir, we operate with deliberate
                restraint—prioritising original sound, long-term artist authorship, and
                uncompromised visual presentation over short-term noise.
              </p>

              <div className="mt-10 border-t border-[#242424] pt-8">
                <Link
                  href="/about"
                  className="inline-flex items-center gap-2.5 text-xs font-semibold tracking-[0.16em] text-[#F5F5F5] uppercase transition-opacity hover:opacity-75"
                >
                  <span>Read About CHENAB</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Upcoming Events */}
      <section className="border-b border-[#222222] bg-[#0A0A0A]">
        <div className="mx-auto max-w-[1360px] px-6 py-20 lg:px-10 lg:py-28">
          <div className="flex flex-col gap-4 border-b border-[#1E1E1E] pb-8 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                04. Live &amp; Events
              </p>
              <h2 className="mt-3 font-display text-3xl font-medium tracking-[-0.02em] text-[#F5F5F5] sm:text-4xl">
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

          <div className="mt-12 grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
            <div className="lg:col-span-4">
              <MediaFrame
                src={MEDIA_ASSETS.eventPosterSession}
                alt="Underground hip-hop showcase stage illuminated by a single overhead spotlight"
                aspectClass="aspect-[3/4]"
                className="lg:h-full"
              />
            </div>

            <div className="flex flex-col justify-between lg:col-span-8">
              <div className="divide-y divide-[#222222] border-t border-b border-[#222222]">
                {SAMPLE_EVENTS.map((eventItem) => (
                  <article
                    key={eventItem.id}
                    className="grid grid-cols-1 gap-4 py-8 sm:grid-cols-12 sm:items-center"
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
                      <p className="mt-2 font-mono text-[11px] text-[#777777]">
                        Status: {eventItem.status}
                      </p>
                    </div>
                    <div className="sm:col-span-3 sm:text-right">
                      <Link
                        href={eventItem.ticketPath}
                        className="inline-flex min-h-[40px] items-center justify-center border border-[#2E2E2E] px-4 py-2 text-[11px] font-medium tracking-[0.14em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-colors hover:border-[#F5F5F5]"
                      >
                        Ticket Info
                      </Link>
                    </div>
                  </article>
                ))}
              </div>

              <p className="mt-6 text-xs text-[#888888]">
                Sample event schedule displayed. Official dates, venues, and online Razorpay
                ticketing will publish on the dedicated{' '}
                <Link
                  href="/ticket"
                  className="text-[#F5F5F5] underline decoration-[#444444] underline-offset-4 hover:decoration-[#F5F5F5]"
                >
                  /ticket
                </Link>{' '}
                portal prior to each show.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 6. Demo Submission CTA */}
      <section className="bg-[#0A0A0A]">
        <div className="mx-auto max-w-[1360px] px-6 py-24 lg:px-10 lg:py-32">
          <div className="border border-[#242424] bg-[#0E0E0E] p-8 sm:p-14 lg:p-16">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-8">
                <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
                  05. Submissions
                </p>
                <h2 className="mt-4 font-display text-3xl font-semibold tracking-[-0.025em] text-[#F5F5F5] sm:text-5xl">
                  HAVE SOMETHING WORTH HEARING?
                </h2>
                <p className="mt-5 max-w-xl text-base leading-relaxed text-[#999999]">
                  We are always open to discovering independent artists and new music.
                </p>
              </div>

              <div className="lg:col-span-4 lg:text-right">
                <Link
                  href="/submit-demo"
                  className="inline-flex min-h-[48px] items-center gap-2.5 bg-[#F5F5F5] px-8 py-3.5 text-xs font-semibold tracking-[0.16em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity duration-150 hover:opacity-90"
                >
                  <span>SUBMIT YOUR DEMO</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      <ReleaseModal release={selectedRelease} onClose={() => setSelectedRelease(null)} />
      <ArtistModal
        artist={selectedArtist}
        releases={SAMPLE_RELEASES}
        onClose={() => setSelectedArtist(null)}
      />
    </>
  );
}
