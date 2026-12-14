import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { SessionUser } from '../auth/session.service';
import { ListSavedQueryDto } from './dto/list-saved-query.dto';
import { SavedService } from './saved.service';

/**
 * Saved items (blueprint §7.2): a user's private bookmarks.
 * All routes are session + CSRF protected; a guest gets 401.
 */
@ApiTags('Saved items')
@Controller('saved')
@UseGuards(SessionAuthGuard, CsrfGuard)
export class SavedController {
  constructor(private readonly savedService: SavedService) {}

  @Get()
  async listSaved(@CurrentUser() user: SessionUser, @Query() query: ListSavedQueryDto) {
    return this.savedService.listForUser(user.id, {
      page: query.page ?? 1,
      limit: query.limit ?? 20,
    });
  }

  @Get(':listingId')
  async isSaved(
    @CurrentUser() user: SessionUser,
    @Param('listingId', ParseUUIDPipe) listingId: string,
  ) {
    return this.savedService.isSaved(user.id, listingId);
  }

  @Post(':listingId')
  @HttpCode(HttpStatus.OK)
  async save(
    @CurrentUser() user: SessionUser,
    @Param('listingId', ParseUUIDPipe) listingId: string,
  ) {
    return this.savedService.save(user.id, listingId);
  }

  @Delete(':listingId')
  @HttpCode(HttpStatus.OK)
  async unsave(
    @CurrentUser() user: SessionUser,
    @Param('listingId', ParseUUIDPipe) listingId: string,
  ) {
    return this.savedService.unsave(user.id, listingId);
  }
}
