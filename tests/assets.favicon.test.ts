import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length >= 24, `${filePath} is too small to be a PNG`);
  assert.equal(buf.subarray(0, 8).equals(PNG_SIGNATURE), true, `${filePath} invalid PNG signature`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `${filePath} missing IHDR chunk`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

test('CHENAB favicon and app icon assets exist in public/ with valid formats and exact dimensions', () => {
  const publicDir = path.resolve(process.cwd(), 'public');

  const appleTouch = readPngDimensions(path.join(publicDir, 'apple-touch-icon.png'));
  assert.deepEqual(appleTouch, { width: 180, height: 180 });

  const icon192 = readPngDimensions(path.join(publicDir, 'icon-192.png'));
  assert.deepEqual(icon192, { width: 192, height: 192 });

  const icon512 = readPngDimensions(path.join(publicDir, 'icon-512.png'));
  assert.deepEqual(icon512, { width: 512, height: 512 });

  const icoBuf = fs.readFileSync(path.join(publicDir, 'favicon.ico'));
  assert.ok(icoBuf.length > 64, 'favicon.ico should not be empty');
  assert.equal(icoBuf.readUInt16LE(0), 0, 'favicon.ico reserved header must be 0');
  assert.equal(icoBuf.readUInt16LE(2), 1, 'favicon.ico image type must be 1 (ICO)');
  const imageCount = icoBuf.readUInt16LE(4);
  assert.ok(imageCount >= 3, `Expected multi-resolution favicon.ico (>=3 entries), found ${imageCount}`);

  const svgText = fs.readFileSync(path.join(publicDir, 'favicon.svg'), 'utf8');
  assert.ok(svgText.includes('<svg'), 'favicon.svg must contain <svg element');
  assert.ok(svgText.includes('viewBox="0 0 512 512"'), 'favicon.svg must define 512x512 viewBox');
  assert.ok(svgText.includes('<path'), 'favicon.svg must render CHENAB emblem path');

  const manifestRaw = fs.readFileSync(path.join(publicDir, 'site.webmanifest'), 'utf8');
  const manifest = JSON.parse(manifestRaw) as {
    name?: string;
    short_name?: string;
    icons?: Array<{ src?: string; sizes?: string; type?: string }>;
  };
  assert.equal(manifest.name, 'CHENAB Media');
  assert.equal(manifest.short_name, 'CHENAB');
  assert.ok(
    manifest.icons?.some((i) => i.src === '/icon-192.png' && i.sizes === '192x192' && i.type === 'image/png')
  );
  assert.ok(
    manifest.icons?.some((i) => i.src === '/icon-512.png' && i.sizes === '512x512' && i.type === 'image/png')
  );
});

test('index.html references favicon.ico, favicon.svg, 180x180 apple-touch-icon, and site.webmanifest', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.ok(html.includes('href="/favicon.ico"'));
  assert.ok(html.includes('href="/favicon.svg"'));
  assert.ok(html.includes('href="/apple-touch-icon.png"'));
  assert.ok(html.includes('sizes="180x180"'));
  assert.ok(html.includes('href="/icon-192.png"'));
  assert.ok(html.includes('href="/site.webmanifest"'));
});
