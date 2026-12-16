import type { Request } from 'express';
import type { StorageEngine } from 'multer';
import { MEDIA_CATEGORIES, type MediaCategory } from '../types/media';

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
]);

export const MAX_IMAGE_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per file (preserved)
export const MAX_UPLOAD_FILES = 10;
export const MAX_UPLOAD_REQUEST_BYTES = 25 * 1024 * 1024; // 25 MiB aggregate buffered files per request
export const MAX_UPLOAD_HTTP_BYTES = MAX_UPLOAD_REQUEST_BYTES + 1024 * 1024; // +1 MiB multipart framing overhead
export const MAX_CONCURRENT_UPLOADS = 2;

export class UploadGuardError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'UploadGuardError';
    this.status = status;
    this.code = code;
  }
}

type RequestWithByteCounter = Request & { _uploadTotalBytes?: number };

/**
 * Bounded in-memory Multer storage that tracks cumulative uploaded file bytes across
 * every part in the same HTTP request and aborts mid-stream if aggregate size exceeds
 * maxTotalBytes (protecting both Content-Length and chunked uploads).
 */
export function createBoundedMemoryStorage(
  maxTotalBytes = MAX_UPLOAD_REQUEST_BYTES
): StorageEngine {
  return {
    _handleFile(req, file, callback) {
      const trackedReq = req as RequestWithByteCounter;
      const chunks: Buffer[] = [];
      let fileBytes = 0;
      let finished = false;

      const fail = (err: Error) => {
        if (finished) return;
        finished = true;
        file.stream.removeAllListeners();
        file.stream.resume();
        callback(err);
      };

      file.stream.on('data', (chunk: Buffer) => {
        if (finished) return;
        const nextTotal = (trackedReq._uploadTotalBytes ?? 0) + chunk.length;
        if (nextTotal > maxTotalBytes) {
          const limitMb = Math.round(maxTotalBytes / (1024 * 1024));
          fail(
            new UploadGuardError(
              413,
              'UPLOAD_PAYLOAD_TOO_LARGE',
              `Total upload batch size exceeds the ${limitMb} MB per-request limit.`
            )
          );
          return;
        }
        trackedReq._uploadTotalBytes = nextTotal;
        fileBytes += chunk.length;
        chunks.push(chunk);
      });

      file.stream.on('error', (err) => fail(err));

      file.stream.on('end', () => {
        if (finished) return;
        finished = true;
        callback(null, {
          buffer: Buffer.concat(chunks, fileBytes),
          size: fileBytes,
        });
      });
    },

    _removeFile(_req, file, callback) {
      delete (file as Partial<Express.Multer.File>).buffer;
      callback(null);
    },
  };
}

export class UploadConcurrencyLimiter {
  private active = 0;
  readonly maxConcurrent: number;

  constructor(maxConcurrent = MAX_CONCURRENT_UPLOADS) {
    this.maxConcurrent = maxConcurrent;
  }

  tryAcquire(): boolean {
    if (this.active >= this.maxConcurrent) {
      return false;
    }
    this.active += 1;
    return true;
  }

  release(): void {
    if (this.active > 0) {
      this.active -= 1;
    }
  }

  getActiveCount(): number {
    return this.active;
  }
}

const CATEGORY_FOLDER_SLUGS: Record<MediaCategory, string> = {
  'Artist photographs': 'artist-photographs',
  'Release artwork': 'release-artwork',
  'Event posters': 'event-posters',
  'Homepage banners': 'homepage-banners',
  'Promotional graphics': 'promotional-graphics',
  'General media': 'general-media',
};

export interface DetectedImageInfo {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif';
  extension: 'jpg' | 'png' | 'webp' | 'avif';
  width: number;
  height: number;
}

export function isValidMediaCategory(value: unknown): value is MediaCategory {
  return typeof value === 'string' && (MEDIA_CATEGORIES as readonly string[]).includes(value);
}

/**
 * Inspects image magic bytes (never trusting file extensions or client MIME claims)
 * and extracts intrinsic pixel dimensions directly from binary headers.
 */
export function detectImageFormatAndDimensions(buffer: Buffer): DetectedImageInfo | null {
  if (!buffer || buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return { mimeType: 'image/png', extension: 'png', width, height };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    const { width, height } = parseJpegDimensions(buffer);
    return { mimeType: 'image/jpeg', extension: 'jpg', width, height };
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 30 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    const { width, height } = parseWebpDimensions(buffer);
    return { mimeType: 'image/webp', extension: 'webp', width, height };
  }

  // AVIF: ....ftypavif or ....ftypavis
  if (buffer.length >= 16 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      const { width, height } = parseAvifDimensions(buffer);
      return { mimeType: 'image/avif', extension: 'avif', width, height };
    }
  }

  return null;
}

function parseJpegDimensions(buffer: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset + 4 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 9 < buffer.length) {
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      return { width, height };
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const segmentLength = buffer.readUInt16BE(offset + 2);
    if (segmentLength < 2) break;
    offset += 2 + segmentLength;
  }
  return { width: 0, height: 0 };
}

function parseWebpDimensions(buffer: Buffer): { width: number; height: number } {
  const chunk = buffer.subarray(12, 16).toString('ascii');
  if (chunk === 'VP8X' && buffer.length >= 30) {
    const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
    const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
    return { width, height };
  }
  if (chunk === 'VP8 ' && buffer.length >= 30) {
    const width = buffer.readUInt16LE(26) & 0x3fff;
    const height = buffer.readUInt16LE(28) & 0x3fff;
    return { width, height };
  }
  if (chunk === 'VP8L' && buffer.length >= 25) {
    const bits = buffer.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { width, height };
  }
  return { width: 0, height: 0 };
}

function parseAvifDimensions(buffer: Buffer): { width: number; height: number } {
  const marker = Buffer.from('ispe', 'ascii');
  const idx = buffer.indexOf(marker);
  if (idx !== -1 && idx + 16 <= buffer.length) {
    const width = buffer.readUInt32BE(idx + 8);
    const height = buffer.readUInt32BE(idx + 12);
    return { width, height };
  }
  return { width: 0, height: 0 };
}

/**
 * Strictly constructs a safe server-side folder path under /chenab/<category-slug>
 * ignoring any traversal segments or arbitrary client paths.
 */
export function sanitizeFolderPath(category: MediaCategory, rawSubfolder?: string): string {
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

export function sanitizeUploadFilename(originalName: string, extension: string): string {
  const stem = originalName
    .replace(/\.[^/.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  const safeStem = stem || 'chenab-media';
  return `${safeStem}.${extension}`;
}

export function isValidLocalMediaFilename(filename: string): boolean {
  return /^[a-zA-Z0-9._-]{4,120}$/.test(filename) && !filename.includes('..');
}
