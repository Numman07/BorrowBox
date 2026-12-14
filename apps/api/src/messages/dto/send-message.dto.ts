import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { trimString } from '../../auth/dto/auth.dto';

/**
 * Send a message in a booking conversation (blueprint §5.6).
 * One to two thousand characters after trimming; the frontend
 * renders the body as plain text, never as HTML.
 */
export class SendMessageDto {
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @IsNotEmpty({ message: 'A message cannot be empty.' })
  @MinLength(1)
  @MaxLength(2000, { message: 'A message can be at most 2000 characters.' })
  body!: string;
}
