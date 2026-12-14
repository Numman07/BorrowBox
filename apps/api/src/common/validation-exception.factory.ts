import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

/**
 * Turn class-validator failures into the blueprint's error shape
 * (§11.6): 400 VALIDATION_ERROR with field-level details, so the
 * frontend can highlight the exact field. The raw validator output
 * never reaches the client.
 *
 * Used by main.ts as the ValidationPipe's exceptionFactory, and by
 * the end-to-end tests so the test app validates exactly like the
 * production bootstrap.
 */
export function validationExceptionFactory(errors: ValidationError[]): BadRequestException {
  const details = errors.flatMap((error) => {
    const messages = error.constraints ? Object.values(error.constraints) : [];
    if (messages.length > 0) {
      return messages.map((message) => ({ field: error.property, message }));
    }
    // Nested object errors: surface the child property.
    return (error.children ?? []).flatMap((child) => {
      const childMessages = child.constraints ? Object.values(child.constraints) : [];
      return childMessages.map((message) => ({
        field: `${error.property}.${child.property}`,
        message,
      }));
    });
  });
  return new BadRequestException({
    code: 'VALIDATION_ERROR',
    message: 'Please correct the highlighted fields.',
    details,
  });
}
