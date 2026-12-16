import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { ArtistModal } from '../components/ArtistModal';
import { MediaFrame } from '../components/MediaFrame';
import { PageHeader } from '../components/PageHeader';
import { useCms } from '../lib/cmsContext';
import { Link } from '../lib/router';
import type { ArtistProfile } from '../types/domain';

export function ArtistsPage() {
  const { cms } = useCms();
  const [activeArtist, setActiveArtist] = useState<ArtistProfile | null>(null);

  return (
    <>
      <PageHeader
        kicker="Roster"
        title="Artists"
        description="Vocalists, producers, and visual collaborators releasing with CHENAB Media."
        meta={
          cms.artists.length > 0
            ? `${cms.artists.length} ${cms.artists.length === 1 ? 'artist' : 'artists'}`
            : 'No artists published yet'
        }
      />

      <section className="mx-auto max-w-[1360px] px-6 py-14 lg:px-10 lg:py-20">
        {cms.artists.length > 0 ? (
          <div className="grid grid-cols-1 gap-12 md:grid-cols-3">
            {cms.artists.map((artist) => (
              <article key={artist.id} className="flex flex-col">
                <button
                  type="button"
                  onClick={() => setActiveArtist(artist)}
                  aria-label={`Open artist profile for ${artist.name}`}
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

                <div className="mt-5 flex items-baseline justify-between gap-4">
                  <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
                    <button
                      type="button"
                      onClick={() => setActiveArtist(artist)}
                      className="text-left transition-opacity hover:opacity-80"
                    >
                      {artist.name}
                    </button>
                  </h2>
                </div>

                <p className="mt-1 font-mono text-xs text-[#999999]">
                  {artist.discipline} · {artist.origin}
                </p>

                <p className="mt-4 text-sm leading-relaxed text-[#AAAAAA]">{artist.bio}</p>

                <div className="mt-5 border-t border-[#1D1D1D] pt-4">
                  <button
                    type="button"
                    onClick={() => setActiveArtist(artist)}
                    className="inline-flex items-center gap-2 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase transition-opacity hover:opacity-75"
                  >
                    <span>Profile</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="border-t border-[#222222] pt-10">
            <p className="font-display text-xl font-medium text-[#F5F5F5]">
              No artists published yet.
            </p>
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-[#888888]">
              Artist profiles and discography links will appear here when published.
            </p>
          </div>
        )}

        {/* Independent Artist Callout */}
        <div className="mt-20 border-t border-[#222222] pt-12">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-12 md:items-center">
            <div className="md:col-span-8">
              <h2 className="font-display text-2xl font-medium text-[#F5F5F5]">Send a Demo</h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#999999]">
                Share unreleased tracks via private streaming links for A&amp;R review.
              </p>
            </div>
            <div className="md:col-span-4 md:text-right">
              <Link
                href="/submit-demo"
                className="inline-flex min-h-[46px] items-center gap-2 bg-[#F5F5F5] px-6 py-3 text-xs font-semibold tracking-[0.15em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
              >
                <span>Submit Demo</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <ArtistModal
        artist={activeArtist}
        releases={cms.releases}
        onClose={() => setActiveArtist(null)}
      />
    </>
  );
}
