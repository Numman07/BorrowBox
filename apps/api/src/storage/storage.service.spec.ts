import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation';
import { validateEnv } from '../config/env.validation';
import { StorageService } from './storage.service';
import type { ProcessedImage } from './image-processing';

const image: ProcessedImage = {
  buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
  mime: 'image/jpeg',
  ext: 'jpg',
  width: 1,
  height: 1,
};

function supabaseStorage(): StorageService {
  const values: Partial<Env> = {
    STORAGE_DRIVER: 'supabase',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    SUPABASE_STORAGE_BUCKET: 'borrowbox',
    UPLOAD_DIR: '/tmp/borrowbox-test-uploads',
  };
  const config = {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>;
  return new StorageService(config);
}

describe('StorageService supabase driver', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('uploads, downloads and deletes through the Storage REST API', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    global.fetch = jest.fn((url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET' });
      if ((init?.method ?? 'GET') === 'GET') {
        return Promise.resolve(new Response(new Uint8Array(image.buffer), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;

    const storage = supabaseStorage();
    const key = await storage.saveListingImage(image);
    expect(key).toMatch(/^listings\/[0-9a-f-]{36}\.jpg$/);
    expect(calls[0]).toEqual({
      url: `https://example.supabase.co/storage/v1/object/borrowbox/${key}`,
      method: 'POST',
    });

    const resolved = storage.resolveListingImage(key);
    expect(resolved).toEqual({ path: key, mime: 'image/jpeg' });
    const bytes = await storage.readImageFile(resolved!.path);
    expect(bytes.equals(image.buffer)).toBe(true);

    await storage.deleteListingImage(key);
    expect(calls[calls.length - 1].method).toBe('DELETE');
  });

  it('avatar keys round-trip as bare filenames', async () => {
    global.fetch = jest.fn(() => Promise.resolve(new Response('{}', { status: 200 })));
    const storage = supabaseStorage();
    const fileName = await storage.saveAvatarImage(image);
    expect(fileName).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    expect(storage.resolveAvatar(fileName)).toEqual({
      path: `avatars/${fileName}`,
      mime: 'image/jpeg',
    });
    await expect(storage.deleteAvatarImage('../escape.jpg')).rejects.toThrow('Unsafe avatar key');
  });

  it('missing object is a 404, not a 500', async () => {
    global.fetch = jest.fn(() =>
      Promise.resolve(new Response('{"error":"not found"}', { status: 404 })),
    );
    const storage = supabaseStorage();
    const key = 'listings/123e4567-e89b-12d3-a456-426614174000.jpg';
    await expect(storage.readImageFile(key)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('missing local file is a 404, not a 500', async () => {
    const storage = supabaseStorage();
    await expect(storage.readImageFile('/tmp/borrowbox-no-such-file.jpg')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('STORAGE_DRIVER env validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/borrowbox',
    SESSION_SECRET: 'test-secret',
  };

  it('defaults to local', () => {
    expect(validateEnv({ ...base }).STORAGE_DRIVER).toBe('local');
  });

  it('requires Supabase credentials for the supabase driver', () => {
    expect(() => validateEnv({ ...base, STORAGE_DRIVER: 'supabase' })).toThrow(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required',
    );
  });

  it('accepts supabase with credentials and defaults the bucket', () => {
    const env = validateEnv({
      ...base,
      STORAGE_DRIVER: 'supabase',
      SUPABASE_URL: 'https://example.supabase.co/',
      SUPABASE_SERVICE_ROLE_KEY: 'key',
    });
    expect(env.STORAGE_DRIVER).toBe('supabase');
    expect(env.SUPABASE_URL).toBe('https://example.supabase.co');
    expect(env.SUPABASE_STORAGE_BUCKET).toBe('borrowbox');
  });
});
