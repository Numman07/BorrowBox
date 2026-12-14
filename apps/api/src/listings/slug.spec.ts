import { generateUniqueSlug, slugifyTitle } from './slug';

describe('slugifyTitle', () => {
  it('lowercases and hyphenates words', () => {
    expect(slugifyTitle('Canon EOS 2000D DSLR Camera')).toBe('canon-eos-2000d-dslr-camera');
  });

  it('collapses punctuation and whitespace into single hyphens', () => {
    expect(slugifyTitle('  Power   Drill!!! (18V)  ')).toBe('power-drill-18v');
  });

  it('falls back to "listing" when nothing slug-safe remains', () => {
    expect(slugifyTitle('!!!')).toBe('listing');
    expect(slugifyTitle('   ')).toBe('listing');
  });

  it('truncates to 100 characters without a trailing hyphen', () => {
    const slug = slugifyTitle('a'.repeat(50) + ' ' + 'b'.repeat(60));
    expect(slug.length).toBeLessThanOrEqual(100);
    expect(slug.endsWith('-')).toBe(false);
  });
});

describe('generateUniqueSlug', () => {
  it('returns the bare slug when free', async () => {
    const slug = await generateUniqueSlug('power-drill', () => Promise.resolve(false));
    expect(slug).toBe('power-drill');
  });

  it('appends -2, -3 on collisions', async () => {
    const taken = new Set(['power-drill', 'power-drill-2']);
    const slug = await generateUniqueSlug('power-drill', (candidate) =>
      Promise.resolve(taken.has(candidate)),
    );
    expect(slug).toBe('power-drill-3');
  });
});
