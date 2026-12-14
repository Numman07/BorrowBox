import { detectImageType } from '../storage/image-validation';
import { isSafeAvatarKey } from './users.service';

/**
 * Avatar validation (blueprint §12.4): the file type is detected
 * from the file signature (magic bytes), never from the browser's
 * MIME type, and only random UUID storage keys are accepted.
 */
describe('detectImageType', () => {
  it('detects a JPEG from its magic bytes', () => {
    const buffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    expect(detectImageType(buffer)).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
  });

  it('detects a PNG from its magic bytes', () => {
    const buffer = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    expect(detectImageType(buffer)).toEqual({ mime: 'image/png', ext: 'png' });
  });

  it('detects a WebP from RIFF....WEBP', () => {
    const buffer = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    expect(detectImageType(buffer)).toEqual({ mime: 'image/webp', ext: 'webp' });
  });

  it('rejects a RIFF file that is not WebP', () => {
    const buffer = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x41, 0x56, 0x49, 0x20,
    ]);
    expect(detectImageType(buffer)).toBeNull();
  });

  it('rejects text, SVG, GIF and truncated files', () => {
    expect(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(detectImageType(Buffer.from('GIF89a'))).toBeNull();
    expect(detectImageType(Buffer.from('hello, this is not an image'))).toBeNull();
    expect(detectImageType(Buffer.from([0xff, 0xd8]))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('isSafeAvatarKey', () => {
  const uuid = '123e4567-e89b-42d3-a456-426614174000';

  it('accepts random UUID keys with a jpg, png or webp extension', () => {
    expect(isSafeAvatarKey(`${uuid}.jpg`)).toBe(true);
    expect(isSafeAvatarKey(`${uuid}.png`)).toBe(true);
    expect(isSafeAvatarKey(`${uuid}.webp`)).toBe(true);
  });

  it('rejects traversal, non-UUID names and unsafe extensions', () => {
    expect(isSafeAvatarKey(`../${uuid}.jpg`)).toBe(false);
    expect(isSafeAvatarKey(`${uuid}.gif`)).toBe(false);
    expect(isSafeAvatarKey(`${uuid}.JPG`)).toBe(false);
    expect(isSafeAvatarKey('not-a-uuid.png')).toBe(false);
    expect(isSafeAvatarKey(`${uuid}`)).toBe(false);
    expect(isSafeAvatarKey(`${uuid}.jpg/extra`)).toBe(false);
  });
});
