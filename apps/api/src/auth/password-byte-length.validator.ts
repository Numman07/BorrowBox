import {
  registerDecorator,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidationOptions,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { PASSWORD_MAX_BYTES } from './password.service';

/**
 * Reject a password longer than bcrypt's 72-byte input limit
 * (correction C). bcrypt silently truncates its input, so without
 * this check a 73-byte password and its first 72 bytes would be
 * the same credential. The byte length is UTF-8: a Bangla
 * character counts as 3 bytes, so 24 Bangla characters are
 * exactly 72 bytes and pass, while 25 (75 bytes) fail.
 */
@ValidatorConstraint({ name: 'isPasswordByteLength', async: false })
export class IsPasswordByteLengthConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= PASSWORD_MAX_BYTES;
  }

  defaultMessage(args: ValidationArguments): string {
    const value = typeof args.value === 'string' ? args.value : '';
    return (
      `Password must be at most ${PASSWORD_MAX_BYTES} bytes ` +
      `(yours is ${Buffer.byteLength(value, 'utf8')} bytes; ` +
      `characters like Bangla letters count as more than one byte).`
    );
  }
}

export function IsPasswordByteLength(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsPasswordByteLengthConstraint,
    });
  };
}
