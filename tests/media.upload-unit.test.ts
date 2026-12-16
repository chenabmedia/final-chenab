import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import type { Request } from 'express';
import { getImageKitServerStatus } from '../src/server/imagekitClient';
import {
  createBoundedMemoryStorage,
  MAX_CONCURRENT_UPLOADS,
  MAX_IMAGE_FILE_SIZE_BYTES,
  MAX_UPLOAD_REQUEST_BYTES,
  UploadConcurrencyLimiter,
  UploadGuardError,
} from '../src/server/mediaSecurity';

function withEnv(
  vars: Record<string, string | undefined>,
  fn: () => void
) {
  const prev = {
    IMAGEKIT_PUBLIC_KEY: process.env.IMAGEKIT_PUBLIC_KEY,
    IMAGEKIT_PRIVATE_KEY: process.env.IMAGEKIT_PRIVATE_KEY,
    IMAGEKIT_URL_ENDPOINT: process.env.IMAGEKIT_URL_ENDPOINT,
  };
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('getImageKitServerStatus rejects missing and malformed ImageKit credentials and accepts valid HTTPS config', () => {
  withEnv(
    {
      IMAGEKIT_PUBLIC_KEY: undefined,
      IMAGEKIT_PRIVATE_KEY: undefined,
      IMAGEKIT_URL_ENDPOINT: undefined,
    },
    () => {
      const status = getImageKitServerStatus();
      assert.equal(status.configured, false);
      assert.match(status.reason ?? '', /Missing required ImageKit credentials/i);
    }
  );

  withEnv(
    {
      IMAGEKIT_PUBLIC_KEY: 'public_key with_space',
      IMAGEKIT_PRIVATE_KEY: 'private_valid',
      IMAGEKIT_URL_ENDPOINT: 'https://ik.imagekit.io/chenab',
    },
    () => {
      const status = getImageKitServerStatus();
      assert.equal(status.configured, false);
      assert.match(status.reason ?? '', /Invalid ImageKit API key/i);
    }
  );

  withEnv(
    {
      IMAGEKIT_PUBLIC_KEY: 'public_valid',
      IMAGEKIT_PRIVATE_KEY: 'private_valid',
      IMAGEKIT_URL_ENDPOINT: 'http://ik.imagekit.io/chenab',
    },
    () => {
      const status = getImageKitServerStatus();
      assert.equal(status.configured, false);
      assert.match(status.reason ?? '', /https:\/\//i);
    }
  );

  withEnv(
    {
      IMAGEKIT_PUBLIC_KEY: 'public_valid',
      IMAGEKIT_PRIVATE_KEY: 'private_valid',
      IMAGEKIT_URL_ENDPOINT: 'https://user:pass@ik.imagekit.io/chenab',
    },
    () => {
      const status = getImageKitServerStatus();
      assert.equal(status.configured, false);
    }
  );

  withEnv(
    {
      IMAGEKIT_PUBLIC_KEY: 'public_valid',
      IMAGEKIT_PRIVATE_KEY: 'private_valid',
      IMAGEKIT_URL_ENDPOINT: 'https://ik.imagekit.io/chenab',
    },
    () => {
      const status = getImageKitServerStatus();
      assert.equal(status.configured, true);
      assert.equal(status.endpointHost, 'ik.imagekit.io');
    }
  );
});

test('createBoundedMemoryStorage enforces aggregate batch limit across multiple files while preserving 10 MB per-file limit', async () => {
  assert.equal(MAX_IMAGE_FILE_SIZE_BYTES, 10 * 1024 * 1024);
  assert.equal(MAX_UPLOAD_REQUEST_BYTES, 25 * 1024 * 1024);

  const storage = createBoundedMemoryStorage(1024);
  const req = {} as Request;

  const pushFile = (size: number) =>
    new Promise<Express.Multer.File>((resolve, reject) => {
      const stream = new PassThrough();
      const fakeFile = { originalname: 'test.png', stream } as unknown as Express.Multer.File;
      storage._handleFile(req, fakeFile, (err, info) => {
        if (err) reject(err);
        else resolve(info as unknown as Express.Multer.File);
      });
      stream.end(Buffer.alloc(size, 1));
    });

  const first = await pushFile(600);
  assert.equal(first.size, 600);

  await assert.rejects(
    pushFile(500),
    (err: unknown) =>
      err instanceof UploadGuardError &&
      err.status === 413 &&
      err.code === 'UPLOAD_PAYLOAD_TOO_LARGE'
  );
});

test('UploadConcurrencyLimiter enforces MAX_CONCURRENT_UPLOADS and cleanly releases slots', () => {
  assert.equal(MAX_CONCURRENT_UPLOADS, 2);
  const limiter = new UploadConcurrencyLimiter(2);

  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), false);
  assert.equal(limiter.getActiveCount(), 2);

  limiter.release();
  assert.equal(limiter.getActiveCount(), 1);
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), false);

  limiter.release();
  limiter.release();
  limiter.release(); // idempotent floor at 0
  assert.equal(limiter.getActiveCount(), 0);
});
