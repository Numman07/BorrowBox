import { ApiProperty } from '@nestjs/swagger';

/**
 * Success-response models for the OpenAPI document (follow-up
 * §4). These classes describe the JSON the API actually
 * returns; they are documentation only and never transform a
 * response. Field sets mirror the serializers and service
 * return shapes exactly — when a payload changes, change the
 * matching model in the same commit so the published contract
 * cannot drift from the runtime again.
 */

/** A plain acknowledgement message, e.g. logout or deletion. */
export class MessageResponseDto {
  @ApiProperty({ example: 'Logged out.' })
  message!: string;
}

/** How many rows a mark-read operation updated. */
export class MarkedResponseDto {
  @ApiProperty({ example: 3, description: 'Rows newly marked as read.' })
  marked!: number;
}

/**
 * Success response for the private/public image delivery
 * routes: the re-encoded image bytes (JPEG, PNG or WebP),
 * never JSON.
 */
export const IMAGE_FILE_RESPONSE = {
  description: 'The image file (re-encoded; metadata stripped).',
  content: {
    'image/jpeg': { schema: { type: 'string', format: 'binary' } },
    'image/png': { schema: { type: 'string', format: 'binary' } },
    'image/webp': { schema: { type: 'string', format: 'binary' } },
  },
} as const;

export class RemovedResponseDto {
  @ApiProperty()
  removed!: boolean;
}
