import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { ArtistModal } from '../components/ArtistModal';
import { MediaFrame } from '../components/MediaFrame';
import { PageHeader } from '../components/PageHeader';
import { SAMPLE_ARTISTS, SAMPLE_RELEASES } from '../data/sampleCatalog';
import { Link } from '../lib/router';
import type { ArtistProfile } from '../types/domain';

export function ArtistsPage() {
  const [activeArtist, setActiveArtist] = useState<ArtistProfile | null>(null);

  return (
    <>
      <PageHeader
        kicker="Roster"
        title="Artists"
        description="Independent vocalists, producers, and collaborators aligned with CHENAB Media. Official artist profiles publish here as signings and releases are announced."
        meta={`${SAMPLE_ARTISTS.length} structured placeholder profiles · Click any entry to inspect profile layout`}
      />

      <section className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
        <div className="grid grid-cols-1 gap-12 md:grid-cols-3">
          {SAMPLE_ARTISTS.map((artist) => (
            <article key={artist.id} className="group flex flex-col">
              <button
                type="button"
                onClick={() => setActiveArtist(artist)}
                aria-label={`Open artist profile for ${artist.name}`}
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

              <div className="mt-6 flex items-baseline justify-between gap-4">
                <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
                  <button
                    type="button"
                    onClick={() => setActiveArtist(artist)}
                    className="text-left transition-opacity hover:opacity-80"
                  >
                    {artist.name}
                  </button>
                </h2>
                <span className="font-mono text-[11px] text-[#777777]">SAMPLE</span>
              </div>

              <p className="mt-1 font-mono text-xs text-[#999999]">
                {artist.discipline} · {artist.origin}
              </p>

              <p className="mt-4 text-sm leading-relaxed text-[#AAAAAA]">{artist.bio}</p>

              <div className="mt-6 border-t border-[#1D1D1D] pt-4">
                <button
                  type="button"
                  onClick={() => setActiveArtist(artist)}
                  className="inline-flex items-center gap-2 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase transition-opacity hover:opacity-75"
                >
                  <span>Open Profile</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </article>
          ))}
        </div>

        {/* Independent Artist Callout */}
        <div className="mt-24 border-t border-[#222222] pt-14">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-12 md:items-center">
            <div className="md:col-span-8">
              <h2 className="font-display text-2xl font-medium text-[#F5F5F5]">
                Building something original?
              </h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#999999]">
                We listen to unreleased demos from vocalists, producers, and self-contained artists
                working outside conventional formulas.
              </p>
            </div>
            <div className="md:col-span-4 md:text-right">
              <Link
                href="/submit-demo"
                className="inline-flex min-h-[46px] items-center gap-2 bg-[#F5F5F5] px-6 py-3 text-xs font-semibold tracking-[0.15em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
              >
                <span>Submit Your Demo</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <ArtistModal
        artist={activeArtist}
        releases={SAMPLE_RELEASES}
        onClose={() => setActiveArtist(null)}
      />
    </>
  );
}
