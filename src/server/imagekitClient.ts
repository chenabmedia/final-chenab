import { buildThumbnailUrl } from '../lib/imagekit';

export interface ImageKitServerStatus {
  configured: boolean;
  endpointHost?: string;
  reason?: string;
}

export interface ImageKitUploadResult {
  fileId: string;
  name: string;
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  size: number;
}

function readServerEnv() {
  const publicKey = (process.env.IMAGEKIT_PUBLIC_KEY ?? '').trim();
  const privateKey = (process.env.IMAGEKIT_PRIVATE_KEY ?? '').trim();
  const urlEndpoint = (process.env.IMAGEKIT_URL_ENDPOINT ?? '').trim();
  return { publicKey, privateKey, urlEndpoint };
}

export function getImageKitServerStatus(): ImageKitServerStatus {
  const { publicKey, privateKey, urlEndpoint } = readServerEnv();
  if (!publicKey || !privateKey || !urlEndpoint) {
    return {
      configured: false,
      reason: 'Missing required ImageKit credentials (IMAGEKIT_PUBLIC_KEY, IMAGEKIT_PRIVATE_KEY, IMAGEKIT_URL_ENDPOINT).',
    };
  }
  if (/\s/.test(publicKey) || /\s/.test(privateKey)) {
    return {
      configured: false,
      reason: 'Invalid ImageKit API key format.',
    };
  }
  try {
    const parsed = new URL(urlEndpoint);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
      return {
        configured: false,
        reason: 'IMAGEKIT_URL_ENDPOINT must be a valid https:// URL without embedded credentials.',
      };
    }
    return { configured: true, endpointHost: parsed.hostname };
  } catch {
    return {
      configured: false,
      reason: 'IMAGEKIT_URL_ENDPOINT is not a valid URL.',
    };
  }
}

/**
 * Uploads an image buffer directly to ImageKit's official Upload REST API
 * using server-side Basic authentication (privateKey:). Never exposes privateKey.
 */
export async function uploadBufferToImageKit(params: {
  buffer: Buffer;
  filename: string;
  folder: string;
  mimeType: string;
  tags?: string[];
}): Promise<ImageKitUploadResult> {
  const { privateKey } = readServerEnv();
  if (!privateKey) {
    throw new Error('ImageKit server credentials are not configured.');
  }

  const formData = new FormData();
  const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimeType });
  formData.append('file', blob, params.filename);
  formData.append('fileName', params.filename);
  formData.append('folder', params.folder);
  formData.append('useUniqueFileName', 'true');
  if (params.tags && params.tags.length > 0) {
    formData.append('tags', params.tags.join(','));
  }

  const basicAuth = Buffer.from(`${privateKey}:`).toString('base64');
  const response = await fetch('https://upload.imagekit.io/api/v1/files/upload', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
    },
    body: formData,
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => 'Upload failed');
    throw new Error(`ImageKit upload error (${response.status}): ${errorText.slice(0, 180)}`);
  }

  const payload = (await response.json()) as {
    fileId?: string;
    name?: string;
    url?: string;
    thumbnailUrl?: string;
    width?: number;
    height?: number;
    size?: number;
  };

  if (!payload.fileId || !payload.url) {
    throw new Error('ImageKit returned an incomplete upload payload.');
  }

  return {
    fileId: payload.fileId,
    name: payload.name ?? params.filename,
    url: payload.url,
    thumbnailUrl: payload.thumbnailUrl || buildThumbnailUrl(payload.url),
    width: typeof payload.width === 'number' ? payload.width : 0,
    height: typeof payload.height === 'number' ? payload.height : 0,
    size: typeof payload.size === 'number' ? payload.size : params.buffer.length,
  };
}

/**
 * Deletes an asset from ImageKit ONLY when explicitly requested by an admin.
 */
export async function deleteRemoteImageKitFile(fileId: string): Promise<void> {
  const { privateKey } = readServerEnv();
  if (!privateKey || !fileId || fileId.startsWith('local_')) return;

  const basicAuth = Buffer.from(`${privateKey}:`).toString('base64');
  const response = await fetch(
    `https://api.imagekit.io/api/v1/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Basic ${basicAuth}`,
      },
    }
  );

  if (!response.ok && response.status !== 404) {
    throw new Error(`ImageKit asset deletion failed (${response.status}).`);
  }
}
