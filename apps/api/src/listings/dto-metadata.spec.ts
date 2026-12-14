import 'reflect-metadata';
import { CreateListingDto } from '../listings/dto/create-listing.dto';
import { UpdateListingDto } from '../listings/dto/update-listing.dto';
import { SearchListingsDto } from '../listings/dto/search-listings.dto';
import { ReplaceAvailabilityBlocksDto } from '../listings/dto/availability-blocks.dto';
import { UploadImageDto } from '../listings/dto/upload-image.dto';
import { ListingsController } from '../listings/listings.controller';
import { CategoriesController } from '../listings/categories.controller';

/**
 * Regression spec for the Phase 3 DTO metadata bug: DTO classes
 * used as @Body() / @Query() parameter types MUST be value
 * imports, never `import type`, or the compiled
 * design:paramtypes metadata names Object instead of the DTO and
 * the ValidationPipe either rejects every property (production
 * build) or skips validation entirely (ts-jest). This spec fails
 * loudly if anyone reintroduces an `import type` for a DTO.
 */
function paramTypes(controller: object, method: string): unknown[] {
  return Reflect.getMetadata('design:paramtypes', controller, method) as unknown[];
}

describe('listings DTO metadata', () => {
  it('create uses CreateListingDto as the @Body() type', () => {
    expect(paramTypes(ListingsController.prototype, 'create')[1]).toBe(CreateListingDto);
  });

  it('update uses UpdateListingDto as the @Body() type', () => {
    expect(paramTypes(ListingsController.prototype, 'update')[2]).toBe(UpdateListingDto);
  });

  it('search uses SearchListingsDto as the @Query() type', () => {
    expect(paramTypes(ListingsController.prototype, 'search')[0]).toBe(SearchListingsDto);
  });

  it('myListings uses MyListingsQueryDto as the @Query() type', async () => {
    const { MyListingsQueryDto } = await import('../listings/dto/search-listings.dto');
    expect(paramTypes(ListingsController.prototype, 'myListings')[1]).toBe(MyListingsQueryDto);
  });

  it('replaceBlocks uses ReplaceAvailabilityBlocksDto as the @Body() type', () => {
    expect(paramTypes(ListingsController.prototype, 'replaceBlocks')[2]).toBe(
      ReplaceAvailabilityBlocksDto,
    );
  });

  it('uploadImage uses UploadImageDto as the @Body() type', () => {
    expect(paramTypes(ListingsController.prototype, 'uploadImage')[2]).toBe(UploadImageDto);
  });

  it('categories controller exists and is importable', () => {
    expect(CategoriesController).toBeDefined();
  });
});
