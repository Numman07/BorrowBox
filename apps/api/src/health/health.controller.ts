import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { HealthResponseDto } from './health-response.dto';
import type { Response } from 'express';
import { HealthService } from './health.service';

interface HealthResponse {
  status: 'ok' | 'error';
  checks: Record<string, 'ok' | 'error'>;
}

/**
 * Health endpoints (blueprint §18).
 * - GET /api/v1/health/live  — process is running; no dependency checks.
 * - GET /api/v1/health/ready — process is running AND PostgreSQL answers.
 * Readiness returns 503 when the database is unreachable.
 */
@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get('live')
  @ApiOkResponse({ type: HealthResponseDto })
  live(): HealthResponse {
    return { status: 'ok', checks: { app: 'ok' } };
  }

  @Get('ready')
  @ApiOkResponse({ type: HealthResponseDto })
  @ApiServiceUnavailableResponse({
    type: HealthResponseDto,
    description: 'PostgreSQL does not answer.',
  })
  async ready(@Res() res: Response): Promise<void> {
    const databaseOk = await this.healthService.checkDatabase();
    const body: HealthResponse = {
      status: databaseOk ? 'ok' : 'error',
      checks: { app: 'ok', database: databaseOk ? 'ok' : 'error' },
    };
    res.status(databaseOk ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).json(body);
  }
}
