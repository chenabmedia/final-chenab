import { useMemo, useState } from 'react';
import { ArrowUpRight, Search } from 'lucide-react';
import { MediaFrame } from '../components/MediaFrame';
import { PageHeader } from '../components/PageHeader';
import { ReleaseModal } from '../components/ReleaseModal';
import { useCms } from '../lib/cmsContext';
import { filterReleases } from '../lib/validation';
import type { ReleaseItem, ReleaseType } from '../types/domain';

const FILTER_OPTIONS: Array<'All' | ReleaseType> = ['All', 'Single', 'EP', 'Album'];

export function MusicPage() {
  const { cms } = useCms();
  const [selectedType, setSelectedType] = useState<'All' | ReleaseType>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeRelease, setActiveRelease] = useState<ReleaseItem | null>(null);

  const filteredReleases = useMemo(
    () => filterReleases(cms.releases, selectedType, searchQuery),
    [cms.releases, selectedType, searchQuery]
  );

  return (
    <>
      <PageHeader
        kicker="Catalogue"
        title="Music"
        description="Singles, EPs, and albums released by CHENAB Media."
        meta={
          cms.releases.length > 0
            ? `${cms.releases.length} ${cms.releases.length === 1 ? 'release' : 'releases'}`
            : 'No releases published yet'
        }
      />

      <section className="mx-auto max-w-[1360px] px-6 py-14 lg:px-10 lg:py-20">
        {/* Filter & Search Bar */}
        <div className="flex flex-col gap-5 border-b border-[#222222] pb-8 md:flex-row md:items-center md:justify-between">
          <div
            role="group"
            aria-label="Filter releases by type"
            className="inline-flex flex-wrap items-center gap-1 border border-[#222222] bg-[#0F0F0F] p-1"
          >
            {FILTER_OPTIONS.map((option) => {
              const active = selectedType === option;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setSelectedType(option)}
                  aria-pressed={active}
                  className={`min-h-[38px] px-4 py-1.5 text-xs font-medium tracking-[0.14em] uppercase whitespace-nowrap shrink-0 transition-colors duration-150 ${
                    active
                      ? 'bg-[#F5F5F5] text-[#0A0A0A]'
                      : 'text-[#999999] hover:text-[#F5F5F5]'
                  }`}
                >
                  {option}
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:max-w-xs">
            <label htmlFor="catalogue-search" className="sr-only">
              Search catalogue
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#777777]"
              aria-hidden="true"
            />
            <input
              id="catalogue-search"
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search title, artist, or catalogue no."
              className="h-11 w-full border border-[#262626] bg-[#0E0E0E] pl-10 pr-4 text-sm text-[#F5F5F5] placeholder:text-[#666666] focus:border-[#F5F5F5] focus:outline-none"
            />
          </div>
        </div>

        {/* Catalogue Grid */}
        {filteredReleases.length > 0 ? (
          <>
            <div className="mt-12 grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-4">
              {filteredReleases.map((release) => (
                <article key={release.id} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => setActiveRelease(release)}
                    aria-label={`Open ${release.title} details`}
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

                  <h2 className="mt-2 font-display text-base font-medium text-[#F5F5F5]">
                    <button
                      type="button"
                      onClick={() => setActiveRelease(release)}
                      className="text-left transition-opacity hover:opacity-80"
                    >
                      {release.title}
                    </button>
                  </h2>

                  <p className="mt-1 text-sm text-[#999999]">
                    {release.artistName}
                    {release.featuredArtists && release.featuredArtists.length > 0
                      ? ` feat. ${release.featuredArtists.join(', ')}`
                      : ''}
                  </p>

                  <div className="mt-4 flex items-center justify-between border-t border-[#1C1C1C] pt-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setActiveRelease(release)}
                      className="font-medium tracking-[0.12em] text-[#F5F5F5] uppercase hover:opacity-75"
                    >
                      Tracklist
                    </button>
                    {release.streamingUrl ? (
                      <a
                        href={release.streamingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#999999] hover:text-[#F5F5F5]"
                      >
                        <span>Stream</span>
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>

            {/* Catalogue Index Table */}
            <div className="mt-20 border-t border-[#222222] pt-12">
              <h2 className="font-mono text-xs tracking-[0.18em] text-[#888888] uppercase">
                Catalogue Index
              </h2>
              <div className="mt-6 overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#222222] font-mono text-[11px] tracking-[0.14em] text-[#888888] uppercase">
                      <th className="py-3 pr-4 font-normal">Cat. No.</th>
                      <th className="py-3 pr-4 font-normal">Title</th>
                      <th className="py-3 pr-4 font-normal">Artist</th>
                      <th className="py-3 pr-4 font-normal">Format</th>
                      <th className="py-3 pr-4 font-normal">Release Date</th>
                      <th className="py-3 text-right font-normal">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A1A1A]">
                    {filteredReleases.map((release) => (
                      <tr key={release.id} className="transition-colors hover:bg-[#111111]">
                        <td className="py-4 pr-4 font-mono text-xs tabular-nums text-[#999999]">
                          {release.catalogNumber}
                        </td>
                        <td className="py-4 pr-4 font-medium text-[#F5F5F5]">{release.title}</td>
                        <td className="py-4 pr-4 text-[#999999]">
                          {release.artistName}
                          {release.featuredArtists && release.featuredArtists.length > 0
                            ? ` feat. ${release.featuredArtists.join(', ')}`
                            : ''}
                        </td>
                        <td className="py-4 pr-4 text-[#CCCCCC]">{release.releaseType}</td>
                        <td className="py-4 pr-4 font-mono text-xs tabular-nums text-[#999999]">
                          {release.releaseDate}
                        </td>
                        <td className="py-4 text-right">
                          <button
                            type="button"
                            onClick={() => setActiveRelease(release)}
                            className="font-mono text-xs tracking-[0.12em] text-[#F5F5F5] uppercase underline decoration-[#3A3A3A] underline-offset-4 hover:decoration-[#F5F5F5]"
                          >
                            Details
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : cms.releases.length === 0 ? (
          <div className="mt-14 border-t border-[#222222] pt-10">
            <p className="font-display text-xl font-medium text-[#F5F5F5]">
              No releases published yet.
            </p>
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-[#888888]">
              Releases will appear here once published.
            </p>
          </div>
        ) : (
          <div className="mt-16 border border-[#222222] bg-[#0E0E0E] p-12 text-center">
            <p className="font-display text-lg text-[#F5F5F5]">No matching releases found.</p>
            <p className="mt-2 text-sm text-[#999999]">
              Adjust your release type filter or clear the search query.
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedType('All');
                setSearchQuery('');
              }}
              className="mt-6 border border-[#2E2E2E] px-5 py-2.5 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5]"
            >
              Reset Filters
            </button>
          </div>
        )}
      </section>

      <ReleaseModal release={activeRelease} onClose={() => setActiveRelease(null)} />
    </>
  );
}
