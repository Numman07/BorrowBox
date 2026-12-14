import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { trimString } from '../../auth/dto/auth.dto';

/**
 * Optional notes for a handover or return step (blueprint §5.5).
 *
 * `conditionNotes` is the item-condition note the owner records
 * when marking ready for pickup, or the borrower records when
 * requesting a return; it is stored on the Handover /
 * ReturnRecord row. `note` is a free note for the confirming
 * party (borrower at pickup, owner at return); it is stored on
 * the BookingEvent so the other participant can see it.
 */
export class HandoverNotesDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(1000)
  conditionNotes?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(1000)
  note?: string;
}
