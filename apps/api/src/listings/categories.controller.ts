import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ListingsService } from './listings.service';

/** Public category list (blueprint §11.3). Active categories only. */
@ApiTags('Listings')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly listings: ListingsService) {}

  @Get()
  async list() {
    const categories = await this.listings.listCategories();
    return { categories };
  }
}
