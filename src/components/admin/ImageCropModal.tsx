import { useEffect, useMemo, useRef, useState } from 'react';
import { Crop, RotateCcw, X } from 'lucide-react';
import {
  ASPECT_PRESETS,
  computeCenteredCropRect,
  validateImageDimensions,
  type AspectPresetId,
} from '../../lib/mediaValidation';

interface ImageCropModalProps {
  open: boolean;
  file: File | null;
  initialPreset?: AspectPresetId;
  onConfirm: (croppedFile: File, dimensions: { width: number; height: number }) => void;
  onClose: () => void;
}

export function ImageCropModal({
  open,
  file,
  initialPreset = 'square',
  onConfirm,
  onClose,
}: ImageCropModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [presetId, setPresetId] = useState<AspectPresetId>(initialPreset);
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !file) {
      setImageEl(null);
      setNaturalSize({ width: 0, height: 0 });
      return;
    }
    setPresetId(initialPreset);
    setZoom(1);
    setPanX(0);
    setPanY(0);
    setError(null);

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setImageEl(img);
      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      setError('Could not load image preview for cropping.');
    };
    img.src = objectUrl;

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [open, file, initialPreset]);

  const activePreset = useMemo(
    () => ASPECT_PRESETS.find((p) => p.id === presetId) ?? ASPECT_PRESETS[0],
    [presetId]
  );

  const cropRect = useMemo(() => {
    if (naturalSize.width <= 0 || naturalSize.height <= 0) {
      return { sx: 0, sy: 0, sWidth: 0, sHeight: 0 };
    }
    return computeCenteredCropRect({
      imgWidth: naturalSize.width,
      imgHeight: naturalSize.height,
      targetRatio: activePreset.ratio,
      zoom,
      panX,
      panY,
    });
  }, [naturalSize, activePreset.ratio, zoom, panX, panY]);

  const dimensionCheck = useMemo(() => {
    if (cropRect.sWidth <= 0 || cropRect.sHeight <= 0) return null;
    return validateImageDimensions(cropRect.sWidth, cropRect.sHeight, presetId);
  }, [cropRect.sWidth, cropRect.sHeight, presetId]);

  useEffect(() => {
    if (!open || !imageEl || !canvasRef.current || cropRect.sWidth <= 0 || cropRect.sHeight <= 0) {
      return;
    }
    const canvas = canvasRef.current;
    const previewMax = 420;
    const scale = Math.min(1, previewMax / Math.max(cropRect.sWidth, cropRect.sHeight));
    const drawW = Math.max(1, Math.round(cropRect.sWidth * scale));
    const drawH = Math.max(1, Math.round(cropRect.sHeight * scale));
    canvas.width = drawW;
    canvas.height = drawH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, drawW, drawH);
    ctx.drawImage(
      imageEl,
      cropRect.sx,
      cropRect.sy,
      cropRect.sWidth,
      cropRect.sHeight,
      0,
      0,
      drawW,
      drawH
    );
  }, [open, imageEl, cropRect]);

  if (!open || !file) return null;

  const handleApplyCrop = async () => {
    if (!imageEl || cropRect.sWidth <= 0 || cropRect.sHeight <= 0) return;
    if (dimensionCheck && !dimensionCheck.valid) {
      setError(dimensionCheck.error ?? 'Selected crop region is smaller than the minimum bounds.');
      return;
    }

    setExporting(true);
    setError(null);
    try {
      const outCanvas = document.createElement('canvas');
      outCanvas.width = cropRect.sWidth;
      outCanvas.height = cropRect.sHeight;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context unavailable in this browser.');
      ctx.drawImage(
        imageEl,
        cropRect.sx,
        cropRect.sy,
        cropRect.sWidth,
        cropRect.sHeight,
        0,
        0,
        cropRect.sWidth,
        cropRect.sHeight
      );

      const outputMime =
        file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg';
      const blob = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob(resolve, outputMime, 0.92)
      );
      if (!blob) throw new Error('Failed to export cropped image.');

      const croppedFile = new File([blob], file.name, {
        type: outputMime,
        lastModified: Date.now(),
      });
      onConfirm(croppedFile, { width: cropRect.sWidth, height: cropRect.sHeight });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to crop image.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="crop-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-y-auto border border-[#2A2A2A] bg-[#0C0C0C] rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-[#222222] px-6 py-4">
          <div>
            <p className="font-mono text-[11px] tracking-[0.16em] text-[#888888] uppercase">
              Crop &amp; Aspect Ratio
            </p>
            <h2 id="crop-modal-title" className="mt-1 font-display text-xl font-medium text-[#F5F5F5]">
              {file.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close crop tool"
            className="inline-flex h-10 w-10 items-center justify-center border border-[#2A2A2A] text-[#F5F5F5] hover:border-[#F5F5F5] rounded-[10px]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 p-6 md:grid-cols-12">
          {/* Canvas Preview */}
          <div className="md:col-span-7 flex flex-col items-center justify-center border border-[#222222] bg-[#080808] p-4 rounded-[16px]">
            <canvas
              ref={canvasRef}
              aria-label="Cropped image preview"
              className="max-h-[340px] max-w-full border border-[#2E2E2E] object-contain rounded-[12px]"
            />
            <div className="mt-3 flex flex-wrap items-center justify-center gap-4 font-mono text-[11px] text-[#888888]">
              <span>
                Source: {naturalSize.width} × {naturalSize.height} px
              </span>
              <span className="text-[#F5F5F5]">
                Output: {cropRect.sWidth} × {cropRect.sHeight} px
              </span>
            </div>
          </div>

          {/* Controls */}
          <div className="md:col-span-5 space-y-5">
            <div>
              <p className="font-mono text-[10px] tracking-[0.14em] text-[#888888] uppercase">
                Aspect Preset
              </p>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                {ASPECT_PRESETS.map((preset) => {
                  const active = presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setPresetId(preset.id)}
                      className={`px-3 py-2 text-left transition-colors rounded-[10px] ${
                        active
                          ? 'bg-[#F5F5F5] text-[#0A0A0A]'
                          : 'border border-[#262626] bg-[#0D0D0D] text-[#CCCCCC] hover:border-[#555555]'
                      }`}
                    >
                      <p className="font-mono text-[11px] font-semibold uppercase">{preset.label}</p>
                      <p
                        className={`text-[10px] ${
                          active ? 'text-[#333333]' : 'text-[#777777]'
                        }`}
                      >
                        {preset.aspectLabel}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3 border-t border-[#202020] pt-4">
              <div>
                <div className="flex justify-between font-mono text-[10px] text-[#AAAAAA] uppercase">
                  <label htmlFor="crop-zoom-range">Zoom</label>
                  <span>{zoom.toFixed(2)}×</span>
                </div>
                <input
                  id="crop-zoom-range"
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="mt-1.5 w-full accent-[#F5F5F5]"
                />
              </div>

              <div>
                <div className="flex justify-between font-mono text-[10px] text-[#AAAAAA] uppercase">
                  <label htmlFor="crop-pan-x">Horizontal Offset</label>
                  <span>{Math.round(panX * 100)}%</span>
                </div>
                <input
                  id="crop-pan-x"
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={panX}
                  onChange={(e) => setPanX(Number(e.target.value))}
                  className="mt-1.5 w-full accent-[#F5F5F5]"
                />
              </div>

              <div>
                <div className="flex justify-between font-mono text-[10px] text-[#AAAAAA] uppercase">
                  <label htmlFor="crop-pan-y">Vertical Offset</label>
                  <span>{Math.round(panY * 100)}%</span>
                </div>
                <input
                  id="crop-pan-y"
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={panY}
                  onChange={(e) => setPanY(Number(e.target.value))}
                  className="mt-1.5 w-full accent-[#F5F5F5]"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPanX(0);
                  setPanY(0);
                }}
                className="inline-flex items-center gap-1.5 font-mono text-[10px] tracking-[0.12em] text-[#999999] uppercase hover:text-[#F5F5F5]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset Framing</span>
              </button>
            </div>

            {dimensionCheck && !dimensionCheck.valid ? (
              <p role="alert" className="border border-[#3A3A3A] bg-[#141414] p-3 text-xs text-[#F5F5F5] rounded-[10px]">
                {dimensionCheck.error}
              </p>
            ) : dimensionCheck?.warning ? (
              <p className="border border-[#2A2A2A] bg-[#101010] p-3 font-mono text-[11px] text-[#AAAAAA] rounded-[10px]">
                {dimensionCheck.warning}
              </p>
            ) : null}

            {error ? (
              <p role="alert" className="border border-[#3A3A3A] bg-[#141414] p-3 text-xs text-[#F5F5F5] rounded-[10px]">
                {error}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#222222] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] border border-[#2E2E2E] px-4 py-2 text-xs uppercase tracking-[0.12em] text-[#F5F5F5] hover:border-[#F5F5F5] rounded-[12px]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={exporting || Boolean(dimensionCheck && !dimensionCheck.valid)}
            onClick={() => void handleApplyCrop()}
            className="inline-flex min-h-[40px] items-center gap-2 bg-[#F5F5F5] px-5 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-[#0A0A0A] hover:opacity-90 disabled:opacity-40 rounded-[12px]"
          >
            <Crop className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{exporting ? 'Cropping...' : 'Apply Crop'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
