import { Controller, Get, Header, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { SeoService } from './seo.service';

@ApiTags('SEO')
@Controller('seo')
export class SeoController {
  constructor(private readonly seoService: SeoService) {}

  @Get('sitemap.xml')
  @Header('Content-Type', 'application/xml; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=3600')
  listingsSitemap(@Req() request: Request): Promise<string> {
    const baseUrl = `${request.protocol}://${request.get('host') ?? ''}`;
    return this.seoService.listingsSitemap(baseUrl);
  }
}
