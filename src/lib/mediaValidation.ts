export type AspectPresetId = 'free' | 'square' | 'poster' | 'landscape';

export interface AspectPreset {
  id: AspectPresetId;
  label: string;
  aspectLabel: string;
  ratio: number | null;
  recommendedWidth: number;
  recommendedHeight: number;
}

export const ASPECT_PRESETS: AspectPreset[] = [
  {
    id: 'free',
    label: 'Freeform',
    aspectLabel: 'Original / Custom',
    ratio: null,
    recommendedWidth: 800,
    recommendedHeight: 600,
  },
  {
    id: 'square',
    label: '1:1 Square',
    aspectLabel: 'Releases & Artists',
    ratio: 1,
    recommendedWidth: 800,
    recommendedHeight: 800,
  },
  {
    id: 'poster',
    label: '3:4 Poster',
    aspectLabel: 'Events & Promos',
    ratio: 3 / 4,
    recommendedWidth: 750,
    recommendedHeight: 1000,
  },
  {
    id: 'landscape',
    label: '16:10 Editorial',
    aspectLabel: 'Hero & About',
    ratio: 16 / 10,
    recommendedWidth: 1280,
    recommendedHeight: 800,
  },
];

export const MIN_IMAGE_DIMENSION_PX = 200;
export const MAX_IMAGE_DIMENSION_PX = 20000;

export interface DimensionValidationResult {
  valid: boolean;
  meetsRecommended: boolean;
  error?: string;
  warning?: string;
}

export function validateImageDimensions(
  width: number,
  height: number,
  presetId: AspectPresetId = 'free'
): DimensionValidationResult {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {
      valid: false,
      meetsRecommended: false,
      error: 'Unable to detect valid pixel dimensions for this image.',
    };
  }
  if (width > MAX_IMAGE_DIMENSION_PX || height > MAX_IMAGE_DIMENSION_PX) {
    return {
      valid: false,
      meetsRecommended: false,
      error: `Image dimensions exceed ${MAX_IMAGE_DIMENSION_PX} px maximum bound.`,
    };
  }
  if (width < MIN_IMAGE_DIMENSION_PX || height < MIN_IMAGE_DIMENSION_PX) {
    return {
      valid: false,
      meetsRecommended: false,
      error: `Image must be at least ${MIN_IMAGE_DIMENSION_PX} × ${MIN_IMAGE_DIMENSION_PX} px (received ${Math.round(width)} × ${Math.round(height)} px).`,
    };
  }

  const preset = ASPECT_PRESETS.find((p) => p.id === presetId) ?? ASPECT_PRESETS[0];
  const meetsRecommended =
    width >= preset.recommendedWidth && height >= preset.recommendedHeight;

  return {
    valid: true,
    meetsRecommended,
    warning: meetsRecommended
      ? undefined
      : `Recommended minimum for ${preset.label} is ${preset.recommendedWidth} × ${preset.recommendedHeight} px.`,
  };
}

export interface CropRect {
  sx: number;
  sy: number;
  sWidth: number;
  sHeight: number;
}

export function computeCenteredCropRect(params: {
  imgWidth: number;
  imgHeight: number;
  targetRatio: number | null;
  zoom: number;
  panX: number; // -1 to 1
  panY: number; // -1 to 1
}): CropRect {
  const w = Math.max(1, params.imgWidth);
  const h = Math.max(1, params.imgHeight);
  const zoom = Math.min(4, Math.max(1, Number.isFinite(params.zoom) ? params.zoom : 1));
  const panX = Math.min(1, Math.max(-1, Number.isFinite(params.panX) ? params.panX : 0));
  const panY = Math.min(1, Math.max(-1, Number.isFinite(params.panY) ? params.panY : 0));

  const naturalRatio = w / h;
  const effectiveRatio =
    params.targetRatio && Number.isFinite(params.targetRatio) && params.targetRatio > 0
      ? params.targetRatio
      : naturalRatio;

  let baseWidth: number;
  let baseHeight: number;
  if (naturalRatio > effectiveRatio) {
    baseHeight = h;
    baseWidth = h * effectiveRatio;
  } else {
    baseWidth = w;
    baseHeight = w / effectiveRatio;
  }

  const sWidth = Math.max(1, Math.round(baseWidth / zoom));
  const sHeight = Math.max(1, Math.round(baseHeight / zoom));

  const maxOffsetX = Math.max(0, w - sWidth);
  const maxOffsetY = Math.max(0, h - sHeight);

  const sx = Math.min(maxOffsetX, Math.max(0, Math.round(((panX + 1) / 2) * maxOffsetX)));
  const sy = Math.min(maxOffsetY, Math.max(0, Math.round(((panY + 1) / 2) * maxOffsetY)));

  return {
    sx,
    sy,
    sWidth: Math.min(w, sWidth),
    sHeight: Math.min(h, sHeight),
  };
}
