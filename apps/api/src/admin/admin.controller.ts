import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { SessionUser } from '../auth/session.service';
import { AdminService } from './admin.service';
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
 * listing and review moderation and the dashboard. ADMIN does
 * all of that, plus user status/role changes, categories and
 * audit search. Users cannot promote themselves and cannot
 * change their own or another admin's status or role (the
 * service enforces the second part).
 */
@ApiTags('Admin')
@Controller('admin')
@UseGuards(SessionAuthGuard, CsrfGuard, RolesGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('dashboard')
  @Roles('MODERATOR', 'ADMIN')
  async getDashboard() {
    return this.adminService.getDashboard();
  }

  @Get('reports')
  @Roles('MODERATOR', 'ADMIN')
  async listReports(@Query() query: ListReportsQueryDto) {
    return this.adminService.listReports(query);
  }

  @Patch('reports/:id')
  @Roles('MODERATOR', 'ADMIN')
  async updateReport(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReportDto,
  ) {
    return this.adminService.updateReport(user.id, id, dto);
  }

  @Get('users')
  @Roles('ADMIN')
  async listUsers(@Query() query: ListUsersQueryDto) {
    return this.adminService.listUsers(query);
  }

  @Patch('users/:id/status')
  @Roles('ADMIN')
  async updateUserStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.adminService.updateUserStatus(user.id, id, dto);
  }

  @Patch('users/:id/role')
  @Roles('ADMIN')
  async updateUserRole(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserRoleDto,
  ) {
    return this.adminService.updateUserRole(user.id, id, dto);
  }

  @Post('users/:id/warn')
  @Roles('MODERATOR', 'ADMIN')
  async warnUser(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WarnUserDto,
  ) {
    return this.adminService.warnUser(user.id, id, dto);
  }

  @Get('listings')
  @Roles('MODERATOR', 'ADMIN')
  async listListings(@Query() query: ListListingsQueryDto) {
    return this.adminService.listListings(query);
  }

  @Patch('listings/:id/moderation')
  @Roles('MODERATOR', 'ADMIN')
  async moderateListing(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModerateListingDto,
  ) {
    return this.adminService.moderateListing(user.id, id, dto);
  }

  @Get('disputes')
  @Roles('MODERATOR', 'ADMIN')
  async listDisputes(@Query() query: ListDisputesQueryDto) {
    return this.adminService.listDisputes(query);
  }

  @Patch('disputes/:id')
  @Roles('MODERATOR', 'ADMIN')
  async resolveDispute(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.adminService.resolveDispute(user.id, id, dto);
  }

  @Get('reviews')
  @Roles('MODERATOR', 'ADMIN')
  async listPendingReviews(@Query() query: AdminListQueryDto) {
    return this.adminService.listPendingReviews(query);
  }

  @Patch('reviews/:id')
  @Roles('MODERATOR', 'ADMIN')
  async moderateReview(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModerateReviewDto,
  ) {
    return this.adminService.moderateReview(user.id, id, dto);
  }

  @Get('categories')
  @Roles('ADMIN')
  async listCategories() {
    return this.adminService.listCategories();
  }

  @Post('categories')
  @Roles('ADMIN')
  async createCategory(@CurrentUser() user: SessionUser, @Body() dto: CreateCategoryDto) {
    return this.adminService.createCategory(user.id, dto);
  }

  @Patch('categories/:id')
  @Roles('ADMIN')
  async updateCategory(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.adminService.updateCategory(user.id, id, dto);
  }

  @Get('audit-logs')
  @Roles('ADMIN')
  async listAuditLogs(@Query() query: ListAuditLogsQueryDto) {
    return this.adminService.listAuditLogs(query);
  }
}
