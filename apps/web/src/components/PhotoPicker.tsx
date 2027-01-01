import { useEffect, useMemo, useRef, useState } from 'react';
import { validatePhotoFiles } from '../lib/photo-validation';

/**
 * A clear photo picker: one big dashed tap area, thumbnails of
 * the chosen photos, and plain words for every problem.
 */

export default function PhotoPicker({
  id,
  files,
  onChange,
  maxPhotos = 8,
  existingCount = 0,
  multiple = true,
  label = 'Add photos',
}: {
  id: string;
  files: File[];
  onChange: (files: File[]) => void;
  maxPhotos?: number;
  /** Photos already saved on the server; they count toward the limit. */
  existingCount?: number;
  multiple?: boolean;
  label?: string;
}): React.ReactElement {
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const total = existingCount + files.length;
  const full = total >= maxPhotos;

  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  function addFiles(incoming: File[]): void {
    const base = multiple ? files : [];
    const { accepted, error: problem } = validatePhotoFiles(
      incoming,
      existingCount + base.length,
      maxPhotos,
    );
    setError(problem);
    if (accepted.length > 0) {
      onChange(multiple ? [...base, ...accepted] : accepted.slice(0, 1));
    }
    if (inputRef.current !== null) inputRef.current.value = '';
  }

  return (
    <div>
      <span id={`${id}-label`} className="block text-sm font-medium text-slate-700">
        {label}
        {multiple ? (
          <span className="ml-2 font-normal text-slate-500">
            {total} of {maxPhotos} photos
          </span>
        ) : null}
      </span>
      <label
        htmlFor={id}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles([...event.dataTransfer.files]);
        }}
        className={`mt-2 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 text-center transition-colors ${multiple ? 'py-8' : 'py-3'} ${
          dragging
            ? 'border-cyan-600 bg-cyan-50'
            : 'border-slate-300 bg-slate-50 hover:border-cyan-600 hover:bg-cyan-50'
        } ${full ? 'pointer-events-none opacity-50' : ''}`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className={multiple ? 'h-10 w-10 text-cyan-700' : 'h-6 w-6 text-cyan-700'}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M6.827 6.175A2.31 2.31 0 0 1 5.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 0 0-1.134-.175 2.31 2.31 0 0 1-1.64-1.055l-.822-1.316a2.122 2.122 0 0 0-1.72-.943H9.632a2.122 2.122 0 0 0-1.72.943l-.823 1.316Z"
          />
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Z"
          />
        </svg>
        <span className="text-base font-semibold text-cyan-800">
          {full ? 'Photo limit reached' : label}
        </span>
        <span className="text-sm text-slate-600">
          {full
            ? `You already have ${maxPhotos} photos. Remove one to add another.`
            : 'Tap to choose from your phone, or drag photos here'}
        </span>
        <span className="text-xs text-slate-500">JPEG, PNG or WebP, up to 5 MB each</span>
      </label>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple={multiple}
        aria-labelledby={`${id}-label`}
        className="sr-only"
        onChange={(event) => addFiles([...(event.target.files ?? [])])}
      />
      {error !== null ? (
        <p className="mt-2 text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
      {files.length > 0 ? (
        <ul className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-4">
          {files.map((file, index) => (
            <li key={`${file.name}-${file.size}-${index}`} className="relative">
              <img
                src={previews[index]}
                alt={`Chosen photo ${index + 1}: ${file.name}`}
                className="aspect-square w-full rounded-lg object-cover"
              />
              {existingCount === 0 && index === 0 && multiple ? (
                <span className="absolute bottom-1 left-1 rounded bg-cyan-700 px-2 py-0.5 text-xs font-semibold text-white">
                  Main photo
                </span>
              ) : null}
              <button
                type="button"
                aria-label={`Remove photo ${file.name}`}
                onClick={() => onChange(files.filter((_, i) => i !== index))}
                className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-white/95 text-base font-bold text-red-700 shadow hover:bg-white"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
