import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { IMAGE_FILE_RESPONSE, MessageResponseDto } from '../common/response.dto';
import {
  AvailabilityBlocksResponseDto,
  AvailabilityResponseDto,
  ListingDetailResponseDto,
  ListingImageResponseDto,
  PaginatedListingsResponseDto,
} from './dto/listing-response.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { RateLimit } from '../auth/rate-limit.decorator';
import type { UploadedImageFile } from '../storage/image-validation';
import type { Response } from 'express';
import { CsrfGuard } from '../auth/csrf.guard';
import { CurrentUser, OptionalCurrentUser } from '../auth/current-user.decorator';
import { OptionalSessionAuthGuard } from '../auth/optional-session-auth.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import type { SessionUser } from '../auth/session.service';
import { ListingsService } from './listings.service';
import type { ListingAction } from './listing-policy';
import { CreateListingDto } from './dto/create-listing.dto';
import { UpdateListingDto } from './dto/update-listing.dto';
import { MyListingsQueryDto, SearchListingsDto } from './dto/search-listings.dto';
import { ReplaceAvailabilityBlocksDto } from './dto/availability-blocks.dto';
import { UploadImageDto } from './dto/upload-image.dto';

/**
 * Listings endpoints (blueprint §11.3).
 *
 * Public reads: search, detail by slug, availability, image
 * files. Everything that changes data needs a session + CSRF
 * token. Listing IDs in URLs are never trusted for ownership —
 * the service checks the owner on every write.
 *
 * NOTE: DTOs are value-imported here, never `import type` (see
 * docs/auth/authentication.md — the Phase 3 DTO metadata bug).
 * Route order matters: /mine is declared before /:slug so the
 * literal path wins.
 */
@ApiTags('Listings')
@Controller('listings')
export class ListingsController {
  constructor(private readonly listings: ListingsService) {}

  @Get()
  @RateLimit({ prefix: 'listing-search', max: 120, windowMs: 60 * 1000 })
  @ApiOkResponse({ type: PaginatedListingsResponseDto })
  async search(@Query() query: SearchListingsDto) {
    return this.listings.searchListings(query);
  }

  @Get('mine')
  @UseGuards(SessionAuthGuard)
  @ApiOkResponse({ type: PaginatedListingsResponseDto })
  async myListings(@CurrentUser() user: SessionUser, @Query() query: MyListingsQueryDto) {
    return this.listings.getMyListings(user.id, query);
  }

  @Get(':slug')
  @UseGuards(OptionalSessionAuthGuard)
  @ApiOkResponse({ type: ListingDetailResponseDto })
  async getBySlug(@Param('slug') slug: string, @OptionalCurrentUser() viewer: SessionUser | null) {
    const detail = await this.listings.getListingDetail(slug, viewer?.id ?? null);
    if (detail === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
    }
    return detail;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiCreatedResponse({ type: ListingDetailResponseDto })
  async create(@CurrentUser() user: SessionUser, @Body() dto: CreateListingDto) {
    return this.listings.createListing(user.id, dto);
  }

  @Patch(':id')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: ListingDetailResponseDto })
  async update(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() dto: UpdateListingDto,
  ) {
    return this.listings.updateListing(user.id, id, dto);
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: ListingDetailResponseDto })
  async publish(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.changeStatus(user, id, 'publish');
  }

  @Post(':id/pause')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: ListingDetailResponseDto })
  async pause(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.changeStatus(user, id, 'pause');
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: ListingDetailResponseDto })
  async archive(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.changeStatus(user, id, 'archive');
  }

  private changeStatus(user: SessionUser, id: string, action: ListingAction) {
    return this.listings.changeStatus(user.id, id, action);
  }

  @Delete(':id')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: MessageResponseDto })
  async remove(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    await this.listings.deleteListing(user.id, id);
    return { message: 'Listing deleted.' };
  }

  @Post(':id/images')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['image'],
      properties: {
        image: { type: 'string', format: 'binary', description: 'JPEG, PNG or WebP, up to 5 MB.' },
        altText: { type: 'string', description: 'Optional alt text for the image.' },
      },
    },
  })
  @RateLimit({ prefix: 'listing-image-upload', max: 60, windowMs: 60 * 1000 })
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @UseInterceptors(FileInterceptor('image'))
  @ApiCreatedResponse({ type: ListingImageResponseDto })
  async uploadImage(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() dto: UploadImageDto,
    @UploadedFile() file: UploadedImageFile | undefined,
  ) {
    return this.listings.uploadImage(user.id, id, file, dto.altText);
  }

  @Delete(':id/images/:imageId')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: MessageResponseDto })
  async deleteImage(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Param('imageId') imageId: string,
  ) {
    await this.listings.deleteImage(user.id, id, imageId);
    return { message: 'Image removed.' };
  }

  @Get(':slug/images/:imageId')
  @UseGuards(OptionalSessionAuthGuard)
  @ApiOkResponse(IMAGE_FILE_RESPONSE)
  async getImage(
    @Param('slug') slug: string,
    @Param('imageId') imageId: string,
    @OptionalCurrentUser() viewer: SessionUser | null,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.listings.getImageFile(slug, imageId, viewer?.id ?? null);
    if (file === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Image not found.' });
    }
    const buffer = await this.listings.readImageFile(file.path);
    // Published images are public and cacheable for a day.
    // Draft/paused images are owner-only: never let a shared
    // cache store them.
    const cacheControl = file.published ? 'public, max-age=86400' : 'private, no-store';
    res.type(file.mime).set('Cache-Control', cacheControl).send(buffer);
  }

  @Put(':id/availability-blocks')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: AvailabilityBlocksResponseDto })
  async replaceBlocks(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() dto: ReplaceAvailabilityBlocksDto,
  ) {
    const blocks = await this.listings.replaceAvailabilityBlocks(user.id, id, dto);
    return { blocks };
  }

  @Get(':id/availability')
  @UseGuards(OptionalSessionAuthGuard)
  @ApiOkResponse({ type: AvailabilityResponseDto })
  async getAvailability(
    @Param('id') id: string,
    @OptionalCurrentUser() viewer: SessionUser | null,
  ) {
    // :id here is the listing UUID (the availability route is
    // addressed by id, unlike detail which uses the slug).
    const availability = await this.listings.getAvailabilityById(id, viewer?.id ?? null);
    if (availability === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
    }
    return availability;
  }
}
