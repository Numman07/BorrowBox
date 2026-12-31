import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AdminMfaGuard } from '../account/mfa.guard';
import { ApiBody, ApiConsumes, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { IMAGE_FILE_RESPONSE } from '../common/response.dto';
import { ReportEvidenceResponseDto, ReportResponseDto } from './dto/report-response.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { RateLimit } from '../auth/rate-limit.decorator';
import type { UploadedImageFile } from '../storage/image-validation';
import type { Response } from 'express';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { SessionUser } from '../auth/session.service';
import { CreateReportDto } from './dto/create-report.dto';
import { ReportsService } from './reports.service';

/**
 * Reports (blueprint §5.8, §11.4). Any active user can report a
 * user, listing, message, booking or review they can see.
 * Evidence photos are private: the reporter and staff only.
 */
@ApiTags('Reports')
@Controller('reports')
@UseGuards(SessionAuthGuard, CsrfGuard, AdminMfaGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Post()
  @RateLimit({ prefix: 'report-create', max: 10, windowMs: 60 * 1000 })
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: ReportResponseDto })
  async createReport(@CurrentUser() user: SessionUser, @Body() dto: CreateReportDto) {
    return this.reportsService.createReport(user.id, user.role, dto);
  }

  @Post(':id/evidence')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['image'],
      properties: {
        image: { type: 'string', format: 'binary', description: 'JPEG, PNG or WebP, up to 5 MB.' },
      },
    },
  })
  @RateLimit({ prefix: 'report-evidence-upload', max: 60, windowMs: 60 * 1000 })
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('image'))
  @ApiCreatedResponse({ type: ReportEvidenceResponseDto })
  async uploadEvidence(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedImageFile | undefined,
  ) {
    return this.reportsService.uploadEvidence(user.id, id, file);
  }

  @Get(':id/evidence/:attachmentId')
  @ApiOkResponse(IMAGE_FILE_RESPONSE)
  async getEvidence(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.reportsService.getEvidenceFile(user.id, user.role, id, attachmentId);
    if (file === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Evidence not found.' });
    }
    const buffer = await this.reportsService.readEvidenceFile(file.path);
    // Private evidence is reporter/staff-only: never let a
    // shared cache store it.
    res.type(file.mime).set('Cache-Control', 'private, no-store').send(buffer);
  }
}
