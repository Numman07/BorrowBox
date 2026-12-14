import { ApiProperty } from '@nestjs/swagger';

/** Health probe result. Readiness returns 503 with status
 * "error" when PostgreSQL does not answer. */
export class HealthResponseDto {
  @ApiProperty({ enum: ['ok', 'error'] })
  status!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string', enum: ['ok', 'error'] },
    example: { app: 'ok', database: 'ok' },
  })
  checks!: Record<string, string>;
}
