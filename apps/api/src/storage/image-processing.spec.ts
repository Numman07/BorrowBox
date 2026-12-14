import sharp from 'sharp';
import { InvalidImageError, MAX_IMAGE_DIMENSION, processListingImage } from './image-processing';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function solidPng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .png()
    .toBuffer();
}

describe('processListingImage', () => {
  it('decodes a valid PNG and keeps its dimensions', async () => {
    const out = await processListingImage(PNG_1X1, { mime: 'image/png', ext: 'png' });
    expect(out.mime).toBe('image/png');
    expect(out.width).toBe(1);
    expect(out.height).toBe(1);
    // The output is a re-encoded PNG, not the input bytes.
    expect(out.buffer.equals(PNG_1X1)).toBe(false);
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe('png');
    expect(meta.width).toBe(1);
  });

  it('resizes a large image to the 1600px cap, keeping aspect', async () => {
    const big = await solidPng(2000, 1000);
    const out = await processListingImage(big, { mime: 'image/png', ext: 'png' });
    expect(out.width).toBe(MAX_IMAGE_DIMENSION);
    expect(out.height).toBe(800);
    const meta = await sharp(out.buffer).metadata();
    expect(meta.width).toBe(1600);
    expect(meta.height).toBe(800);
  });

  it('rejects a truncated file with a valid header', async () => {
    const big = await solidPng(64, 64);
    const truncated = big.subarray(0, Math.floor(big.length / 2));
    await expect(
      processListingImage(truncated, { mime: 'image/png', ext: 'png' }),
    ).rejects.toBeInstanceOf(InvalidImageError);
  });

  it('rejects an image wider than the decode cap', async () => {
    const wide = await sharp({
      create: { width: 9000, height: 10, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .png()
      .toBuffer();
    await expect(
      processListingImage(wide, { mime: 'image/png', ext: 'png' }),
    ).rejects.toBeInstanceOf(InvalidImageError);
  });

  it('strips EXIF metadata on re-encode', async () => {
    const withExif = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 200, g: 100, b: 50 } },
    })
      .jpeg()
      .withMetadata({ exif: { IFD0: { Make: 'BorrowBoxTestCamera' } } })
      .toBuffer();
    expect(withExif.includes(Buffer.from('BorrowBoxTestCamera'))).toBe(true);
    const out = await processListingImage(withExif, { mime: 'image/jpeg', ext: 'jpg' });
    expect(out.buffer.includes(Buffer.from('BorrowBoxTestCamera'))).toBe(false);
    const meta = await sharp(out.buffer).metadata();
    expect(meta.exif).toBeUndefined();
  });
});
