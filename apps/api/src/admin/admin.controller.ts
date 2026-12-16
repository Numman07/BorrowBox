import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { IMAGE_FILE_RESPONSE } from '../common/response.dto';
import {
  AdminCategoryResponseDto,
  CategoryAckResponseDto,
  DashboardResponseDto,
  DisputeCaseResponseDto,
  DisputeResolutionResponseDto,
  ListingModerationResponseDto,
  PaginatedAdminAuditLogsDto,
  PaginatedAdminDisputesDto,
  PaginatedAdminListingsDto,
  PaginatedAdminReportsDto,
  PaginatedAdminReviewsDto,
  PaginatedAdminUsersDto,
  ReportCaseResponseDto,
  ReportUpdateResponseDto,
  ReviewModerationResponseDto,
  UserRoleResponseDto,
  UserStatusResponseDto,
  WarnUserResponseDto,
} from './dto/admin-response.dto';
import type { Response } from 'express';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentSession, CurrentUser } from '../auth/current-user.decorator';
import type { SessionUser } from '../auth/session.service';
import { AdminService } from './admin.service';
import { AdminMfaGuard } from '../account/mfa.guard';
import {
  CreateCategoryDto,
  ListAuditLogsQueryDto,
  ListDisputesQueryDto,
  ListListingsQueryDto,
  ListReportsQueryDto,
  ListUsersQueryDto,
  AdminListQueryDto,
  ModerateListingDto,
  ModerateReviewDto,
  ResolveDisputeDto,
  UpdateCategoryDto,
  UpdateReportDto,
  UpdateUserRoleDto,
  UpdateUserStatusDto,
  WarnUserDto,
} from './dto/admin.dto';

/**
 * Admin and moderation (blueprint §5.8, §11.5).
 *
 * Scoped permissions: MODERATOR handles reports, disputes,
 * listing and review moderation, the dashboard, and
 * restricting/suspending ordinary user accounts (blueprint
 * §3). ADMIN does all of that, plus role changes, categories
 * and audit search. Users cannot promote themselves and
 * cannot change their own or another admin's status or role;
 * moderators cannot touch moderator/admin accounts (the
 * service enforces both).
 */
@ApiTags('Admin')
@Controller('admin')
@UseGuards(SessionAuthGuard, CsrfGuard, RolesGuard, AdminMfaGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('dashboard')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: DashboardResponseDto })
  async getDashboard() {
    return this.adminService.getDashboard();
  }

  @Get('reports')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: PaginatedAdminReportsDto })
  async listReports(@Query() query: ListReportsQueryDto) {
    return this.adminService.listReports(query);
  }

  @Get('reports/:id')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: ReportCaseResponseDto })
  async getReportCase(@CurrentUser() user: SessionUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getReportCase(user.id, id);
  }

  @Patch('reports/:id')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: ReportUpdateResponseDto })
  async updateReport(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReportDto,
  ) {
    return this.adminService.updateReport(user.id, id, dto);
  }

  @Get('users')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: PaginatedAdminUsersDto })
  async listUsers(@Query() query: ListUsersQueryDto) {
    return this.adminService.listUsers(query);
  }

  @Patch('users/:id/status')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: UserStatusResponseDto })
  async updateUserStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.adminService.updateUserStatus(user.id, user.role, id, dto);
  }

  @Patch('users/:id/role')
  @Roles('ADMIN')
  @ApiOkResponse({ type: UserRoleResponseDto })
  async updateUserRole(
    @CurrentUser() user: SessionUser,
    @CurrentSession() session: { id: string },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserRoleDto,
  ) {
    return this.adminService.updateUserRole(user.id, session.id, id, dto);
  }

  @Post('users/:id/warn')
  @Roles('MODERATOR', 'ADMIN')
  @ApiCreatedResponse({ type: WarnUserResponseDto })
  async warnUser(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WarnUserDto,
  ) {
    return this.adminService.warnUser(user.id, id, dto);
  }

  @Get('listings')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: PaginatedAdminListingsDto })
  async listListings(@Query() query: ListListingsQueryDto) {
    return this.adminService.listListings(query);
  }

  @Patch('listings/:id/moderation')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: ListingModerationResponseDto })
  async moderateListing(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModerateListingDto,
  ) {
    return this.adminService.moderateListing(user.id, id, dto);
  }

  @Get('disputes')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: PaginatedAdminDisputesDto })
  async listDisputes(@Query() query: ListDisputesQueryDto) {
    return this.adminService.listDisputes(query);
  }

  @Get('disputes/:id')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: DisputeCaseResponseDto })
  async getDisputeCase(@CurrentUser() user: SessionUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getDisputeCase(user.id, id);
  }

  /**
   * Staff delivery of one booking evidence file (correction
   * B): the ordinary booking evidence route stays
   * participant-only, so the case view uses this explicitly
   * authorized route. A GET, so no CSRF token is needed; the
   * session cookie alone authorizes it, and the access is
   * audited in the service.
   */
  @Get('bookings/:id/evidence/:attachmentId')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse(IMAGE_FILE_RESPONSE)
  async getBookingEvidenceForStaff(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.adminService.getBookingEvidenceForStaff(user.id, id, attachmentId);
    if (file === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Evidence not found.' });
    }
    const buffer = await this.adminService.readEvidenceFile(file.path);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', buffer.length);
    // Private evidence: never let a shared cache store it.
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buffer);
  }

  @Patch('disputes/:id')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: DisputeResolutionResponseDto })
  async resolveDispute(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.adminService.resolveDispute(user.id, id, dto);
  }

  @Get('reviews')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: PaginatedAdminReviewsDto })
  async listPendingReviews(@Query() query: AdminListQueryDto) {
    return this.adminService.listPendingReviews(query);
  }

  @Patch('reviews/:id')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: ReviewModerationResponseDto })
  async moderateReview(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModerateReviewDto,
  ) {
    return this.adminService.moderateReview(user.id, id, dto);
  }

  @Get('categories')
  @Roles('ADMIN')
  @ApiOkResponse({ type: [AdminCategoryResponseDto] })
  async listCategories() {
    return this.adminService.listCategories();
  }

  @Post('categories')
  @Roles('ADMIN')
  @ApiCreatedResponse({ type: CategoryAckResponseDto })
  async createCategory(@CurrentUser() user: SessionUser, @Body() dto: CreateCategoryDto) {
    return this.adminService.createCategory(user.id, dto);
  }

  @Patch('categories/:id')
  @Roles('ADMIN')
  @ApiOkResponse({ type: CategoryAckResponseDto })
  async updateCategory(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.adminService.updateCategory(user.id, id, dto);
  }

  @Get('audit-logs')
  @Roles('ADMIN')
  @ApiOkResponse({ type: PaginatedAdminAuditLogsDto })
  async listAuditLogs(@Query() query: ListAuditLogsQueryDto) {
    return this.adminService.listAuditLogs(query);
  }
}
