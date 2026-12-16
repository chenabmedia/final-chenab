import { useEffect, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { buildThumbnailUrl, filterMediaItems, formatFileSize } from '../../lib/imagekit';
import { MEDIA_CATEGORIES, type MediaCategory, type MediaItem } from '../../types/media';

interface MediaPickerModalProps {
  open: boolean;
  items: MediaItem[];
  initialCategory?: 'All' | MediaCategory;
  currentMediaId?: string;
  onSelect: (item: MediaItem) => void;
  onClose: () => void;
}

export function MediaPickerModal({
  open,
  items,
  initialCategory = 'All',
  currentMediaId,
  onSelect,
  onClose,
}: MediaPickerModalProps) {
  const [category, setCategory] = useState<'All' | MediaCategory>(initialCategory);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!open) return;
    setCategory(initialCategory);
    setSearch('');
  }, [open, initialCategory]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filtered = useMemo(
    () => filterMediaItems(items, { category, folder: 'All', search }),
    [items, category, search]
  );

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="media-picker-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-5xl flex-col border border-[#2A2A2A] bg-[#0C0C0C]"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[#222222] px-6 py-4">
          <div>
            <p className="font-mono text-[11px] tracking-[0.16em] text-[#888888] uppercase">
              Media Library
            </p>
            <h2 id="media-picker-title" className="mt-1 font-display text-xl font-medium text-[#F5F5F5]">
              Select Existing Image
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close media picker"
            className="inline-flex h-10 w-10 items-center justify-center border border-[#2A2A2A] text-[#F5F5F5] hover:border-[#F5F5F5]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Filter Controls */}
        <div className="flex flex-col gap-3 border-b border-[#222222] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {(['All', ...MEDIA_CATEGORIES] as const).map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-3 py-1.5 text-[11px] font-medium tracking-[0.1em] uppercase whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#F5F5F5] text-[#0A0A0A]'
                      : 'border border-[#242424] text-[#999999] hover:text-[#F5F5F5]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:max-w-[240px]">
            <label htmlFor="picker-search" className="sr-only">
              Search media library
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777777]"
              aria-hidden="true"
            />
            <input
              id="picker-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search media..."
              className="h-9 w-full border border-[#262626] bg-[#0A0A0A] pl-9 pr-3 text-xs text-[#F5F5F5] placeholder:text-[#666666] focus:border-[#F5F5F5] focus:outline-none"
            />
          </div>
        </div>

        {/* Grid */}
        <div className="flex-1 overflow-y-auto p-6">
          {filtered.length > 0 ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
              {filtered.map((item) => {
                const isSelected = item.id === currentMediaId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelect(item);
                      onClose();
                    }}
                    className={`group flex flex-col border text-left transition-colors ${
                      isSelected
                        ? 'border-[#F5F5F5] bg-[#161616]'
                        : 'border-[#222222] bg-[#101010] hover:border-[#555555]'
                    }`}
                  >
                    <div className="aspect-square w-full overflow-hidden bg-[#0A0A0A]">
                      <img
                        src={buildThumbnailUrl(item.thumbnailUrl || item.url)}
                        alt={item.displayName}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                      />
                    </div>
                    <div className="p-3">
                      <p className="truncate text-xs font-medium text-[#F5F5F5]">
                        {item.displayName}
                      </p>
                      <p className="mt-1 truncate font-mono text-[10px] text-[#888888]">
                        {item.width > 0 ? `${item.width}×${item.height}` : 'Image'} ·{' '}
                        {formatFileSize(item.fileSize)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="border border-[#222222] p-10 text-center">
              <p className="text-sm text-[#CCCCCC]">No images match the current filter.</p>
              <button
                type="button"
                onClick={() => {
                  setCategory('All');
                  setSearch('');
                }}
                className="mt-4 border border-[#2E2E2E] px-4 py-2 text-xs uppercase tracking-[0.12em] text-[#F5F5F5] hover:border-[#F5F5F5]"
              >
                Show All Media
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
