import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildImageKitSrcSet,
  buildOptimizedImageUrl,
  buildThumbnailUrl,
  filterMediaItems,
  formatFileSize,
  isImageKitUrl,
  isSafeImageUrl,
  isStrictHttpsUrl,
} from './imagekit';
import {
  detectImageFormatAndDimensions,
  isValidLocalMediaFilename,
  sanitizeFolderPath,
  sanitizeUploadFilename,
} from '../server/mediaSecurity';
import type { MediaItem } from '../types/media';

test('ImageKit URL transformation generates responsive WebP/AVIF URLs and leaves non-ImageKit URLs untouched', () => {
  const ikUrl = 'https://ik.imagekit.io/chenab/release-artwork/cover.jpg';
  assert.equal(isImageKitUrl(ikUrl), true);

  const optimized = buildOptimizedImageUrl(ikUrl, { width: 800, quality: 'auto', format: 'auto' });
  assert.ok(optimized.includes('tr=w-800%2Cq-auto%2Cf-auto') || optimized.includes('tr=w-800,q-auto,f-auto'));

  const original = buildOptimizedImageUrl(ikUrl, { preserveOriginal: true });
  assert.equal(original, ikUrl);

  const srcSet = buildImageKitSrcSet(ikUrl, [400, 800]);
  assert.ok(srcSet && srcSet.includes('400w') && srcSet.includes('800w'));

  const thumb = buildThumbnailUrl(ikUrl);
  assert.ok(thumb.includes('w-480'));

  const localUrl = '/api/media/local/sample.png';
  assert.equal(isImageKitUrl(localUrl), false);
  assert.equal(buildOptimizedImageUrl(localUrl, { width: 800 }), localUrl);
  assert.equal(buildImageKitSrcSet(localUrl), undefined);
});

test('isSafeImageUrl and isStrictHttpsUrl require https externally and reject http:// and XSS schemes', () => {
  assert.equal(isStrictHttpsUrl('https://ik.imagekit.io/chenab/a.jpg'), true);
  assert.equal(isStrictHttpsUrl('http://ik.imagekit.io/chenab/a.jpg'), false);
  assert.equal(isStrictHttpsUrl('/api/media/local/photo.webp'), false);

  assert.equal(isSafeImageUrl('https://ik.imagekit.io/chenab/a.jpg'), true);
  assert.equal(isSafeImageUrl('/api/media/local/photo.webp'), true);
  assert.equal(isSafeImageUrl('http://example.com/a.jpg'), false);
  assert.equal(isSafeImageUrl('http://localhost:3000/api/media/local/a.jpg'), false);
  assert.equal(
    isSafeImageUrl('http://localhost:3000/api/media/local/a.jpg', { allowHttpLocalhost: true }),
    true
  );
  assert.equal(isSafeImageUrl('javascript:alert(1)'), false);
  assert.equal(isSafeImageUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeImageUrl('//evil.example/a.jpg'), false);
});

test('detectImageFormatAndDimensions verifies PNG magic bytes, reads dimensions, and rejects spoofed files', () => {
  // Minimal valid PNG header with 320x240 IHDR
  const pngBuffer = Buffer.alloc(32);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngBuffer, 0);
  pngBuffer.writeUInt32BE(320, 16);
  pngBuffer.writeUInt32BE(240, 20);

  const pngInfo = detectImageFormatAndDimensions(pngBuffer);
  assert.ok(pngInfo);
  assert.equal(pngInfo.mimeType, 'image/png');
  assert.equal(pngInfo.extension, 'png');
  assert.equal(pngInfo.width, 320);
  assert.equal(pngInfo.height, 240);

  // Spoofed SVG/HTML disguised as image
  const spoofedSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal(detectImageFormatAndDimensions(spoofedSvg), null);
});

test('sanitizeFolderPath and sanitizeUploadFilename block directory traversal and untrusted paths', () => {
  assert.equal(
    sanitizeFolderPath('Release artwork', '../../../etc/passwd'),
    '/chenab/release-artwork/etc-passwd'
  );
  assert.equal(
    sanitizeFolderPath('Artist photographs', 'Spring 2027!'),
    '/chenab/artist-photographs/spring-2027'
  );
  assert.equal(sanitizeFolderPath('General media', ''), '/chenab/general-media');

  assert.equal(sanitizeUploadFilename('../../evil<script>.PNG', 'png'), 'evil-script.png');
  assert.equal(isValidLocalMediaFilename('1734000-abcd-cover.png'), true);
  assert.equal(isValidLocalMediaFilename('../secret.json'), false);
  assert.equal(isValidLocalMediaFilename('a/b.png'), false);
});

test('filterMediaItems filters accurately by category, folder, and search query', () => {
  const sample: MediaItem[] = [
    {
      id: 'm1',
      imagekitFileId: 'ik_001',
      originalFilename: 'hero.jpg',
      displayName: 'Valley Banner',
      url: 'https://ik.imagekit.io/chenab/hero.jpg',
      thumbnailUrl: 'https://ik.imagekit.io/chenab/hero.jpg',
      fileType: 'image/jpeg',
      fileSize: 204800,
      width: 1920,
      height: 1080,
      category: 'Homepage banners',
      folder: '/chenab/homepage-banners',
      associatedEntityType: 'homepage',
      associatedEntityId: 'homepage-hero',
      uploadedAt: '2026-12-13T00:00:00Z',
      uploadedBy: 'Admin',
      storageProvider: 'imagekit',
    },
    {
      id: 'm2',
      imagekitFileId: 'ik_002',
      originalFilename: 'cover.png',
      displayName: 'EP Cover Art',
      url: 'https://ik.imagekit.io/chenab/cover.png',
      thumbnailUrl: 'https://ik.imagekit.io/chenab/cover.png',
      fileType: 'image/png',
      fileSize: 1048576,
      width: 1024,
      height: 1024,
      category: 'Release artwork',
      folder: '/chenab/release-artwork/spring',
      associatedEntityType: 'release',
      associatedEntityId: 'sample-release-01',
      uploadedAt: '2026-12-13T00:00:00Z',
      uploadedBy: 'Admin',
      storageProvider: 'imagekit',
    },
  ];

  assert.equal(
    filterMediaItems(sample, { category: 'Release artwork', folder: 'All', search: '' }).length,
    1
  );
  assert.equal(
    filterMediaItems(sample, { category: 'All', folder: '/chenab/homepage-banners', search: '' }).length,
    1
  );
  assert.equal(
    filterMediaItems(sample, { category: 'All', folder: 'All', search: 'ik_002' }).length,
    1
  );
  assert.equal(formatFileSize(204800), '200 KB');
  assert.equal(formatFileSize(1048576), '1.00 MB');
});
