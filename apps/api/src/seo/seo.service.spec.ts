import { SeoService } from './seo.service';

describe('SeoService listings sitemap', () => {
  it('includes only published, non-deleted listings with slug and lastmod', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([
        { slug: 'camera-tripod', updatedAt: new Date('2027-01-01T00:00:00.000Z') },
      ]);
    const service = new SeoService({ listing: { findMany } } as never);
    const xml = await service.listingsSitemap('https://example.com');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'PUBLISHED', deletedAt: null },
        select: { slug: true, updatedAt: true },
      }),
    );
    expect(xml).toContain('https://example.com/listings/camera-tripod');
    expect(xml).toContain('<lastmod>2027-01-01T00:00:00.000Z</lastmod>');
  });
});
