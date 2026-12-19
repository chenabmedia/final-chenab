import { useEffect } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import type { ReleaseItem } from '../types/domain';
import { Link } from '../lib/router';
import { MediaFrame } from './MediaFrame';

interface ReleaseModalProps {
  release: ReleaseItem | null;
  onClose: () => void;
}

export function ReleaseModal({ release, onClose }: ReleaseModalProps) {
  useEffect(() => {
    if (!release) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [release, onClose]);

  if (!release) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="release-modal-title"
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
              {release.catalogNumber} · {release.releaseType} · {release.releaseDate}
            </p>
            <h2
              id="release-modal-title"
              className="mt-2 font-display text-2xl font-medium tracking-tight text-[#F5F5F5]"
            >
              {release.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close release details"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center border border-[#2A2A2A] text-[#F5F5F5] transition-colors hover:border-[#F5F5F5] rounded-[10px]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-8 md:grid-cols-12">
          <div className="md:col-span-5">
            <MediaFrame
              src={release.coverImage}
              alt={`${release.title} cover artwork`}
              plateVariant={release.artworkPlate}
              plateLabel={release.catalogNumber}
              plateSublabel={release.releaseType}
            />
          </div>

          <div className="flex flex-col justify-between md:col-span-7">
            <div>
              <p className="text-xs font-mono text-[#999999]">
                Artist: <span className="text-[#F5F5F5]">{release.artistName}</span>
                {release.featuredArtists && release.featuredArtists.length > 0 ? (
                  <>
                    {' '}
                    · Feat.{' '}
                    <span className="text-[#F5F5F5]">{release.featuredArtists.join(', ')}</span>
                  </>
                ) : null}
              </p>
              {release.notes ? (
                <p className="mt-4 text-sm leading-relaxed text-[#CCCCCC]">{release.notes}</p>
              ) : null}
              {release.credits ? (
                <div className="mt-4 border-l-2 border-[#2A2A2A] pl-3">
                  <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
                    Credits
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[#AAAAAA]">{release.credits}</p>
                </div>
              ) : null}

              <div className="mt-6 border-t border-[#222222] pt-4">
                <h3 className="font-mono text-[11px] tracking-[0.16em] text-[#999999] uppercase">
                  Tracklist
                </h3>
                <ol className="mt-3 divide-y divide-[#1A1A1A]">
                  {release.tracks.map((track) => (
                    <li
                      key={track.number}
                      className="flex items-center justify-between py-2.5 text-sm"
                    >
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-xs tabular-nums text-[#777777]">
                          {track.number}
                        </span>
                        <span className="text-[#F5F5F5]">{track.title}</span>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-[#999999]">
                        {track.duration}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-[#222222] pt-5">
              <a
                href={release.streamingUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 bg-[#F5F5F5] px-5 py-2.5 text-xs font-medium tracking-[0.14em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90 rounded-[12px]"
              >
                <span>{release.streamingLabel}</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
              <Link
                href="/artists"
                onClick={onClose}
                className="inline-flex items-center border border-[#2E2E2E] px-4 py-2.5 text-xs font-medium tracking-[0.14em] text-[#F5F5F5] uppercase transition-colors hover:border-[#F5F5F5] rounded-[12px]"
              >
                View Artists
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
