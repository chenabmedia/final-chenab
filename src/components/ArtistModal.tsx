import { useEffect } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import type { ArtistProfile, ReleaseItem } from '../types/domain';
import { Link } from '../lib/router';
import { MediaFrame } from './MediaFrame';

interface ArtistModalProps {
  artist: ArtistProfile | null;
  releases: ReleaseItem[];
  onClose: () => void;
}

export function ArtistModal({ artist, releases, onClose }: ArtistModalProps) {
  useEffect(() => {
    if (!artist) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [artist, onClose]);

  if (!artist) return null;

  const artistReleases = releases.filter((item) => {
    if (item.artistSlug === artist.slug) return true;
    if (item.featuredArtistSlugs?.includes(artist.slug)) return true;
    return (
      item.featuredArtists?.some(
        (name) => name.trim().toLowerCase() === artist.name.trim().toLowerCase()
      ) ?? false
    );
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="artist-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="relative max-h-[90vh] w-full max-w-3xl overflow-y-auto border border-[#2A2A2A] bg-[#0F0F0F] p-6 sm:p-8 rounded-[20px]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#222222] pb-5">
          <div>
            <p className="font-mono text-xs text-[#999999]">
              {artist.discipline} · {artist.origin}
            </p>
            <h2
              id="artist-modal-title"
              className="mt-2 font-display text-2xl font-medium tracking-tight text-[#F5F5F5]"
            >
              {artist.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close artist profile"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center border border-[#2A2A2A] text-[#F5F5F5] transition-colors hover:border-[#F5F5F5] rounded-[10px]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-8 md:grid-cols-12">
          <div className="md:col-span-5">
            <MediaFrame
              src={artist.portraitImage}
              alt={`${artist.name} portrait`}
              aspectClass="aspect-square"
              plateVariant={artist.portraitPlate}
              plateLabel={artist.name}
              plateSublabel={artist.discipline}
            />
          </div>

          <div className="flex flex-col justify-between md:col-span-7">
            <div>
              <h3 className="font-mono text-[11px] tracking-[0.16em] text-[#999999] uppercase">
                Biography
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-[#CCCCCC]">{artist.bio}</p>

              <div className="mt-6 border-t border-[#222222] pt-5">
                <h3 className="font-mono text-[11px] tracking-[0.16em] text-[#999999] uppercase">
                  Releases
                </h3>
                {artistReleases.length > 0 ? (
                  <ul className="mt-3 divide-y divide-[#1A1A1A]">
                    {artistReleases.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-4 py-2.5 text-sm"
                      >
                        <div>
                          <p className="text-[#F5F5F5]">
                            {item.title}
                            {item.artistSlug !== artist.slug ? (
                              <span className="ml-2 font-mono text-[10px] tracking-[0.12em] text-[#888888] uppercase">
                                Featured
                              </span>
                            ) : null}
                          </p>
                          <p className="font-mono text-xs text-[#888888]">
                            {item.catalogNumber} · {item.releaseType} · {item.releaseDate}
                          </p>
                        </div>
                        <a
                          href={item.streamingUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-[#CCCCCC] hover:text-[#F5F5F5]"
                        >
                          <span>Listen</span>
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-sm text-[#888888]">No published releases yet.</p>
                )}
              </div>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-[#222222] pt-5">
              {artist.socialLinks.spotify ? (
                <a
                  href={artist.socialLinks.spotify}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 border border-[#2E2E2E] px-4 py-2 text-xs text-[#F5F5F5] transition-colors hover:border-[#F5F5F5] rounded-[12px]"
                >
                  <span>Spotify</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              ) : null}
              {artist.socialLinks.instagram ? (
                <a
                  href={artist.socialLinks.instagram}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 border border-[#2E2E2E] px-4 py-2 text-xs text-[#F5F5F5] transition-colors hover:border-[#F5F5F5] rounded-[12px]"
                >
                  <span>Instagram</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              ) : null}
              <Link
                href="/contact"
                onClick={onClose}
                className="inline-flex items-center bg-[#F5F5F5] px-4 py-2 text-xs font-medium tracking-[0.12em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90 rounded-[12px]"
              >
                Booking Inquiry
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
