import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Dynamic sitemap of public listings for search engines.
 * Only PUBLISHED, non-deleted listings are included, matching the
 * public visibility rule; only the slug and last update time are
 * exposed. */
@Injectable()
export class SeoService {
  constructor(private readonly prisma: PrismaService) {}

  async listingsSitemap(baseUrl: string): Promise<string> {
    const listings = await this.prisma.listing.findMany({
      where: { status: 'PUBLISHED', deletedAt: null },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: 5000,
    });
    const urls = listings
      .map(
        (listing) =>
          `  <url><loc>${escapeXml(`${baseUrl}/listings/${listing.slug}`)}</loc><lastmod>${listing.updatedAt.toISOString()}</lastmod></url>`,
      )
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  }
}
