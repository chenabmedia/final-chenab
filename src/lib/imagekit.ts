import type { MediaCategory, MediaItem } from '../types/media';

export interface ImageTransformOptions {
  width?: number;
  height?: number;
  quality?: 'auto' | number;
  format?: 'auto' | 'webp' | 'avif' | 'orig';
  crop?: 'at_max' | 'maintain_ratio' | 'force';
  focus?: 'auto' | 'center';
  preserveOriginal?: boolean;
}

export interface SafeUrlOptions {
  allowRelative?: boolean;
  allowHttpLocalhost?: boolean;
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

export function isStrictHttpsUrl(url: string | undefined | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 1200 || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isSafeImageUrl(
  url: string | undefined | null,
  options: SafeUrlOptions = {}
): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 1200 || /\s/.test(trimmed)) return false;

  const allowRelative = options.allowRelative ?? true;
  if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (options.allowHttpLocalhost && parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isImageKitUrl(url: string): boolean {
  if (!url || !url.startsWith('http')) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'ik.imagekit.io' ||
      parsed.hostname.endsWith('.imagekit.io') ||
      parsed.searchParams.has('ik-sdk-version')
    );
  } catch {
    return false;
  }
}

/**
 * Generates an ImageKit-optimized URL using ImageKit URL transformation syntax
 * (?tr=w-...,q-auto,f-auto) for WebP/AVIF auto-delivery, responsive sizing,
 * and automatic quality optimization while leaving the original URL untouched
 * in storage. Non-ImageKit URLs pass through safely unchanged.
 */
export function buildOptimizedImageUrl(
  url: string | undefined,
  options: ImageTransformOptions = {}
): string {
  if (!url || !isSafeImageUrl(url)) return '';
  if (options.preserveOriginal || !isImageKitUrl(url)) return url;

  const transforms: string[] = [];
  if (options.width && options.width > 0) {
    transforms.push(`w-${Math.round(options.width)}`);
  }
  if (options.height && options.height > 0) {
    transforms.push(`h-${Math.round(options.height)}`);
  }
  if (options.crop) {
    transforms.push(`c-${options.crop}`);
  } else if (options.width && options.height) {
    transforms.push('c-at_max');
  }
  if (options.focus) {
    transforms.push(`fo-${options.focus}`);
  }
  transforms.push(`q-${options.quality ?? 'auto'}`);
  transforms.push(`f-${options.format ?? 'auto'}`);

  try {
    const parsed = new URL(url);
    parsed.searchParams.set('tr', transforms.join(','));
    return parsed.toString();
  } catch {
    return url;
  }
}

export function buildImageKitSrcSet(
  url: string | undefined,
  widths: number[] = [480, 960, 1440, 1920],
  options: Omit<ImageTransformOptions, 'width' | 'height'> & { square?: boolean } = {}
): string | undefined {
  if (!url || !isImageKitUrl(url)) return undefined;
  return widths
    .map((width) => {
      const transformOptions: ImageTransformOptions = options.square
        ? {
            width,
            height: width,
            crop: options.crop ?? 'maintain_ratio',
            focus: options.focus ?? 'auto',
            quality: options.quality ?? 'auto',
            format: options.format ?? 'auto',
          }
        : {
            width,
            crop: options.crop,
            focus: options.focus,
            quality: options.quality ?? 'auto',
            format: options.format ?? 'auto',
          };
      return `${buildOptimizedImageUrl(url, transformOptions)} ${width}w`;
    })
    .join(', ');
}

export function buildSquareImageUrl(url: string | undefined, size = 1200): string {
  return buildOptimizedImageUrl(url, {
    width: size,
    height: size,
    crop: 'maintain_ratio',
    focus: 'auto',
    quality: 'auto',
    format: 'auto',
  });
}

export function buildThumbnailUrl(url: string | undefined): string {
  if (!url || !isSafeImageUrl(url)) return '';
  if (!isImageKitUrl(url)) return url;
  return buildOptimizedImageUrl(url, {
    width: 480,
    height: 480,
    crop: 'at_max',
    quality: 'auto',
    format: 'auto',
  });
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function filterMediaItems(
  items: MediaItem[],
  filters: {
    category: 'All' | MediaCategory;
    folder: 'All' | string;
    search: string;
  }
): MediaItem[] {
  const query = filters.search.trim().toLowerCase();

  return items.filter((item) => {
    if (filters.category !== 'All' && item.category !== filters.category) {
      return false;
    }
    if (filters.folder !== 'All' && item.folder !== filters.folder) {
      return false;
    }
    if (!query) return true;

    return (
      item.displayName.toLowerCase().includes(query) ||
      item.originalFilename.toLowerCase().includes(query) ||
      item.category.toLowerCase().includes(query) ||
      item.folder.toLowerCase().includes(query) ||
      item.imagekitFileId.toLowerCase().includes(query) ||
      item.associatedEntityId.toLowerCase().includes(query)
    );
  });
}

const CATEGORY_FOLDER_SLUGS: Record<MediaCategory, string> = {
  'Artist photographs': 'artist-photographs',
  'Release artwork': 'release-artwork',
  'Event posters': 'event-posters',
  'Homepage banners': 'homepage-banners',
  'Promotional graphics': 'promotional-graphics',
  'General media': 'general-media',
};

export function buildCategoryFolder(category: MediaCategory, rawSubfolder?: string): string {
  const base = `/chenab/${CATEGORY_FOLDER_SLUGS[category]}`;
  if (!rawSubfolder || typeof rawSubfolder !== 'string') return base;
  const cleaned = rawSubfolder
    .toLowerCase()
    .replace(/\.+/g, '')
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned ? `${base}/${cleaned}` : base;
}

