import sharp from 'sharp';
import type { ImageMimeType } from './image-validation';

/** Longest side of a stored listing image, in pixels. Larger
 * uploads are resized down (never up). */
export const MAX_IMAGE_DIMENSION = 1600;

/** An image larger than this on either side is rejected outright
 * instead of decoded — decoding a gigapixel image would exhaust
 * memory. 8000px is far above any real item photo. */
const MAX_DECODE_DIMENSION = 8000;

/** Quality for lossy re-encodes (JPEG/WebP). PNG keeps its
 * lossless encoding. */
const LOSSY_QUALITY = 85;

/** Thrown when an uploaded file is not a usable image. The
 * service maps it to 400 INVALID_IMAGE. */
export class InvalidImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidImageError';
  }
}

export interface ProcessedImage {
  /** Re-encoded bytes (EXIF and other metadata stripped — sharp
   * never copies metadata unless withMetadata() is called). */
  buffer: Buffer;
  mime: ImageMimeType;
  ext: string;
  width: number;
  height: number;
}

/**
 * Validate and re-encode an uploaded listing image (blueprint
 * §5.2, §12.4): the file must actually decode as a JPEG, PNG or
 * WebP (a valid header on a corrupt file is not enough), its
 * dimensions are checked, it is resized to at most 1600px on the
 * longest side, and it is re-encoded — which strips EXIF and any
 * other embedded metadata.
 */
export async function processListingImage(
  input: Buffer,
  detected: { mime: ImageMimeType; ext: string },
): Promise<ProcessedImage> {
  let pipeline: ReturnType<typeof sharp>;
  try {
    pipeline = sharp(input, { failOn: 'error' });
  } catch {
    throw new InvalidImageError('Image could not be decoded.');
  }
  let metadata: Awaited<ReturnType<typeof pipeline.metadata>>;
  try {
    metadata = await pipeline.metadata();
  } catch {
    throw new InvalidImageError('Image could not be decoded.');
  }
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width < 1 || height < 1) {
    throw new InvalidImageError('Image has no usable dimensions.');
  }
  if (width > MAX_DECODE_DIMENSION || height > MAX_DECODE_DIMENSION) {
    throw new InvalidImageError(
      `Image is too large (${width}x${height}px). Maximum side is ${MAX_DECODE_DIMENSION}px.`,
    );
  }
  // Decode fully: metadata() alone does not prove the pixel data
  // is intact. toBuffer() with failOn 'error' throws on truncation.
  // resolveWithObject reports the real output dimensions, so the
  // returned width/height always match the stored file.
  const needsResize = width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION;
  let encoder = pipeline;
  if (needsResize) {
    encoder = encoder.resize(MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION, {
      fit: 'inside',
      withoutEnlargement: true,
    });
  }
  try {
    switch (detected.mime) {
      case 'image/jpeg': {
        const out = await encoder
          .jpeg({ quality: LOSSY_QUALITY })
          .toBuffer({ resolveWithObject: true });
        return {
          buffer: out.data,
          mime: detected.mime,
          ext: detected.ext,
          width: out.info.width,
          height: out.info.height,
        };
      }
      case 'image/png': {
        const out = await encoder.png().toBuffer({ resolveWithObject: true });
        return {
          buffer: out.data,
          mime: detected.mime,
          ext: detected.ext,
          width: out.info.width,
          height: out.info.height,
        };
      }
      case 'image/webp': {
        const out = await encoder
          .webp({ quality: LOSSY_QUALITY })
          .toBuffer({ resolveWithObject: true });
        return {
          buffer: out.data,
          mime: detected.mime,
          ext: detected.ext,
          width: out.info.width,
          height: out.info.height,
        };
      }
    }
  } catch (error) {
    if (error instanceof InvalidImageError) throw error;
    throw new InvalidImageError('Image could not be decoded.');
  }
}
