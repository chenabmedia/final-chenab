import { useState } from 'react';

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
}

function ArchivalPlate({
  variant,
  label,
  sublabel,
}: {
  variant?: MediaFrameProps['plateVariant'];
  label?: string;
  sublabel?: string;
}) {
  return (
    <div className="relative h-full w-full bg-[#111111] flex flex-col justify-between p-6 select-none overflow-hidden">
      <svg
        aria-hidden="true"
        viewBox="0 0 400 400"
        className="absolute inset-0 h-full w-full opacity-25"
        preserveAspectRatio="none"
      >
        {variant === 'studio-02' ? (
          <>
            <line x1="0" y1="120" x2="400" y2="120" stroke="#F5F5F5" strokeWidth="0.75" />
            <line x1="0" y1="280" x2="400" y2="280" stroke="#F5F5F5" strokeWidth="0.75" />
            <circle cx="200" cy="200" r="92" fill="none" stroke="#F5F5F5" strokeWidth="0.75" />
            <circle cx="200" cy="200" r="24" fill="none" stroke="#F5F5F5" strokeWidth="0.75" />
          </>
        ) : variant === 'studio-03' ? (
          <>
            <line x1="133" y1="0" x2="133" y2="400" stroke="#F5F5F5" strokeWidth="0.75" />
            <line x1="266" y1="0" x2="266" y2="400" stroke="#F5F5F5" strokeWidth="0.75" />
            <rect x="76" y="76" width="248" height="248" fill="none" stroke="#F5F5F5" strokeWidth="0.75" />
          </>
        ) : (
          <>
            <line x1="0" y1="0" x2="400" y2="400" stroke="#F5F5F5" strokeWidth="0.75" />
            <circle cx="200" cy="200" r="118" fill="none" stroke="#F5F5F5" strokeWidth="0.75" />
            <circle cx="200" cy="200" r="14" fill="none" stroke="#F5F5F5" strokeWidth="0.75" />
          </>
        )}
      </svg>

      <div className="relative z-10 flex items-center justify-between text-[11px] font-mono tracking-[0.16em] text-[#999999] uppercase">
        <span>CHENAB ARCHIVE</span>
        <span>PLATE</span>
      </div>

      <div className="relative z-10 border-t border-[#262626] pt-4">
        <p className="font-display text-sm font-medium tracking-[0.06em] text-[#F5F5F5]">
          {label ?? 'Visual Asset Slot'}
        </p>
        {sublabel ? (
          <p className="mt-1 text-xs text-[#999999]">{sublabel}</p>
        ) : null}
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
  bleedCrop = false,
  className = '',
  imgClassName = '',
  priority = false,
}: MediaFrameProps) {
  const [hasError, setHasError] = useState(false);

  const showImage = Boolean(src) && !hasError;

  return (
    <div
      className={`relative overflow-hidden bg-[#111111] border border-[#222222] ${aspectClass} ${className}`}
    >
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding={priority ? 'sync' : 'async'}
          referrerPolicy="no-referrer"
          onError={() => setHasError(true)}
          className={`h-full w-full object-cover transition-transform duration-500 ease-out ${
            bleedCrop ? 'scale-[1.12]' : ''
          } ${imgClassName}`}
        />
      ) : (
        <ArchivalPlate variant={plateVariant} label={plateLabel ?? alt} sublabel={plateSublabel} />
      )}
    </div>
  );
}
