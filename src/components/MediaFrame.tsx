import { useEffect, useState } from 'react';
import {
  buildImageKitSrcSet,
  buildOptimizedImageUrl,
  isSafeImageUrl,
} from '../lib/imagekit';

interface MediaFrameProps {
  src?: string;
  alt: string;
  aspectClass?: string;
  plateVariant?: 'plate-01' | 'plate-02' | 'plate-03' | 'plate-04' | 'studio-01' | 'studio-02' | 'studio-03';
  plateLabel?: string;
  plateSublabel?: string;
  bleedCrop?: boolean;
  className?: string;
  imgClassName?: string;
  priority?: boolean;
  optimizeWidth?: number;
  sizes?: string;
  squareVariant?: boolean;
}

function ArchivalPlate({
  label,
  sublabel,
}: {
  variant?: MediaFrameProps['plateVariant'];
  label?: string;
  sublabel?: string;
}) {
  return (
    <div className="flex h-full w-full flex-col justify-end bg-[#111111] p-5 select-none">
      <div className="border-t border-[#222222] pt-3">
        <p className="font-display text-sm font-medium text-[#E5E5E5]">
          {label ?? 'Artwork Pending'}
        </p>
        {sublabel ? <p className="mt-1 text-xs text-[#888888]">{sublabel}</p> : null}
      </div>
    </div>
  );
}

export function MediaFrame({
  src,
  alt,
  aspectClass = 'aspect-square',
  plateVariant,
  plateLabel,
  plateSublabel,
  className = '',
  imgClassName = '',
  priority = false,
  optimizeWidth = 1200,
  sizes = '(max-width: 768px) 100vw, 50vw',
  squareVariant,
}: MediaFrameProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  const useSquareTransform =
    squareVariant ?? aspectClass.split(/\s+/).includes('aspect-square');
  const safeSrc = isSafeImageUrl(src) ? src : undefined;
  const optimizedSrc = safeSrc
    ? buildOptimizedImageUrl(
        safeSrc,
        useSquareTransform
          ? {
              width: optimizeWidth,
              height: optimizeWidth,
              crop: 'maintain_ratio',
              focus: 'auto',
              quality: 'auto',
              format: 'auto',
            }
          : { width: optimizeWidth, quality: 'auto', format: 'auto' }
      )
    : undefined;
  const srcSet = safeSrc
    ? useSquareTransform
      ? buildImageKitSrcSet(safeSrc, [400, 800, 1200], {
          square: true,
          crop: 'maintain_ratio',
          focus: 'auto',
        })
      : buildImageKitSrcSet(safeSrc)
    : undefined;
  const showImage = Boolean(optimizedSrc) && !hasError;

  return (
    <div
      className={`relative overflow-hidden bg-[#111111] border border-[#222222] rounded-[16px] ${aspectClass} ${className}`}
    >
      {showImage ? (
        <img
          src={optimizedSrc}
          srcSet={srcSet}
          sizes={srcSet ? sizes : undefined}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding={priority ? 'sync' : 'async'}
          referrerPolicy="no-referrer"
          onError={() => setHasError(true)}
          className={`h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03] ${imgClassName}`}
        />
      ) : (
        <ArchivalPlate variant={plateVariant} label={plateLabel ?? alt} sublabel={plateSublabel} />
      )}
    </div>
  );
}
