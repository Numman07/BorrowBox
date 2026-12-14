import 'reflect-metadata';
import { ReviewsController } from './reviews/reviews.controller';
import { SubmitReviewDto } from './reviews/dto/submit-review.dto';
import { ReportsController } from './reports/reports.controller';
import { CreateReportDto } from './reports/dto/create-report.dto';
import { AdminController } from './admin/admin.controller';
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
} from './admin/dto/admin.dto';

/**
 * Regression test for the Phase 3 DTO bug: DTOs used as @Body()
 * or @Query() parameter types must be value imports, never
 * `import type`, or Nest's design:paramtypes metadata collapses
 * to Object and the global ValidationPipe either rejects every
 * property or skips validation entirely (in the production
 * build).
 */
describe('trust DTO metadata', () => {
  it('keeps SubmitReviewDto as the @Body() parameter type of submitReview', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      ReviewsController.prototype,
      'submitReview',
    ) as unknown[];
    expect(paramTypes[2]).toBe(SubmitReviewDto);
  });

  it('keeps CreateReportDto as the @Body() parameter type of createReport', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      ReportsController.prototype,
      'createReport',
    ) as unknown[];
    expect(paramTypes[1]).toBe(CreateReportDto);
  });

  it('keeps ListReportsQueryDto as the @Query() parameter type of listReports', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'listReports',
    ) as unknown[];
    expect(paramTypes[0]).toBe(ListReportsQueryDto);
  });

  it('keeps UpdateReportDto as the @Body() parameter type of updateReport', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'updateReport',
    ) as unknown[];
    expect(paramTypes[2]).toBe(UpdateReportDto);
  });

  it('keeps ListUsersQueryDto as the @Query() parameter type of listUsers', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'listUsers',
    ) as unknown[];
    expect(paramTypes[0]).toBe(ListUsersQueryDto);
  });

  it('keeps UpdateUserStatusDto as the @Body() parameter type of updateUserStatus', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'updateUserStatus',
    ) as unknown[];
    expect(paramTypes[2]).toBe(UpdateUserStatusDto);
  });

  it('keeps UpdateUserRoleDto as the @Body() parameter type of updateUserRole', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'updateUserRole',
    ) as unknown[];
    // Index 3: user, session, id, then the DTO.
    expect(paramTypes[3]).toBe(UpdateUserRoleDto);
  });

  it('keeps WarnUserDto as the @Body() parameter type of warnUser', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'warnUser',
    ) as unknown[];
    expect(paramTypes[2]).toBe(WarnUserDto);
  });

  it('keeps ListListingsQueryDto as the @Query() parameter type of listListings', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'listListings',
    ) as unknown[];
    expect(paramTypes[0]).toBe(ListListingsQueryDto);
  });

  it('keeps ModerateListingDto as the @Body() parameter type of moderateListing', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'moderateListing',
    ) as unknown[];
    expect(paramTypes[2]).toBe(ModerateListingDto);
  });

  it('keeps ListDisputesQueryDto as the @Query() parameter type of listDisputes', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'listDisputes',
    ) as unknown[];
    expect(paramTypes[0]).toBe(ListDisputesQueryDto);
  });

  it('keeps ResolveDisputeDto as the @Body() parameter type of resolveDispute', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'resolveDispute',
    ) as unknown[];
    expect(paramTypes[2]).toBe(ResolveDisputeDto);
  });

  it('keeps AdminListQueryDto as the @Query() parameter type of listPendingReviews', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'listPendingReviews',
    ) as unknown[];
    expect(paramTypes[0]).toBe(AdminListQueryDto);
  });

  it('keeps ModerateReviewDto as the @Body() parameter type of moderateReview', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'moderateReview',
    ) as unknown[];
    expect(paramTypes[2]).toBe(ModerateReviewDto);
  });

  it('keeps CreateCategoryDto as the @Body() parameter type of createCategory', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'createCategory',
    ) as unknown[];
    expect(paramTypes[1]).toBe(CreateCategoryDto);
  });

  it('keeps UpdateCategoryDto as the @Body() parameter type of updateCategory', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'updateCategory',
    ) as unknown[];
    expect(paramTypes[2]).toBe(UpdateCategoryDto);
  });

  it('keeps ListAuditLogsQueryDto as the @Query() parameter type of listAuditLogs', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AdminController.prototype,
      'listAuditLogs',
    ) as unknown[];
    expect(paramTypes[0]).toBe(ListAuditLogsQueryDto);
  });
});
