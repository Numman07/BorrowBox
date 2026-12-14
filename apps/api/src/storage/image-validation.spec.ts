import sharp from 'sharp';
import { detectImageType, isSafeListingImageKey, isSafeSeedImageKey } from './image-validation';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('detectImageType', () => {
  it('detects JPEG, PNG and WebP by signature', async () => {
    const jpeg = await sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .jpeg()
      .toBuffer();
    const webp = await sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 0, g: 255, b: 0 } },
    })
      .webp()
      .toBuffer();
    expect(detectImageType(jpeg)).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
    expect(detectImageType(PNG_1X1)).toEqual({ mime: 'image/png', ext: 'png' });
    expect(detectImageType(webp)).toEqual({ mime: 'image/webp', ext: 'webp' });
  });

  it('rejects SVG, GIF, text and empty buffers', () => {
    expect(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(detectImageType(Buffer.from('GIF89a'))).toBeNull();
    expect(detectImageType(Buffer.from('hello world'))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });

  it('rejects RIFF data that is not WebP', () => {
    const riffNotWebp = Buffer.from('RIFFxxxxWAVExxxx');
    expect(detectImageType(riffNotWebp)).toBeNull();
  });
});

describe('storage key safety', () => {
  it('accepts only listings/<uuid>.<ext> keys', () => {
    expect(isSafeListingImageKey('listings/123e4567-e89b-12d3-a456-426614174000.jpg')).toBe(true);
    expect(isSafeListingImageKey('listings/../../etc/passwd')).toBe(false);
    expect(isSafeListingImageKey('listings/123e4567-e89b-12d3-a456-426614174000.svg')).toBe(false);
    expect(isSafeListingImageKey('avatars/123e4567-e89b-12d3-a456-426614174000.jpg')).toBe(false);
  });

  it('accepts only seed-assets/<name>.svg keys', () => {
    expect(isSafeSeedImageKey('seed-assets/canon-eos-2000d.svg')).toBe(true);
    expect(isSafeSeedImageKey('seed-assets/../../secret.svg')).toBe(false);
    expect(isSafeSeedImageKey('seed-assets/photo.png')).toBe(false);
  });
});
