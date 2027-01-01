import { useState } from 'react';

/**
 * An image that never shows the browser's broken-image icon.
 *
 * Uploaded photos can disappear (for example an old file lost in a
 * storage migration) while the listing row still points at them.
 * When the file fails to load, this renders a calm placeholder in
 * the same box instead: a soft gradient with the first letter of
 * the label. The placeholder keeps the caller's sizing classes so
 * the layout never jumps.
 */
export default function SafeImage({
  src,
  alt,
  className,
  fallbackLabel,
  loading,
}: {
  src: string;
  alt: string;
  className?: string;
  /** Text whose first letter is shown if the image cannot load. */
  fallbackLabel?: string;
  loading?: 'lazy' | 'eager';
}): React.ReactElement {
  // Remember which src failed, so a new src (for example switching
  // gallery photos) automatically gets a fresh try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = failedSrc === src;

  if (failed || src === '') {
    const letter = (fallbackLabel ?? alt).trim().charAt(0).toUpperCase() || '?';
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex items-center justify-center bg-gradient-to-br from-cyan-50 to-slate-200 font-bold text-slate-400 ${className ?? ''}`}
      >
        <span aria-hidden="true" className="text-4xl">
          {letter}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      onError={() => setFailedSrc(src)}
    />
  );
}
