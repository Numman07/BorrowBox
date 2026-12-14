import 'reflect-metadata';
import { AuthController } from './auth.controller';
import {
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';
import { UsersController } from '../users/users.controller';
import { ChangePasswordDto, RequestDeletionDto, UpdateProfileDto } from '../users/dto/users.dto';

/**
 * Regression test for a real Phase 3 bug: the controllers imported
 * their DTOs with `import type`, so the compiled `design:paramtypes`
 * metadata referenced `Function`/`Object` instead of the DTO class.
 * The global ValidationPipe then either validated against a class
 * with no metadata (production build: every property rejected as
 * "should not exist") or skipped validation entirely (ts-jest: a
 * 9-character password registered successfully). DTOs used as
 * @Body() parameter types must be value imports so the metadata
 * names the DTO class at runtime.
 */
function paramTypes(target: object, method: string): unknown[] {
  return (Reflect.getMetadata('design:paramtypes', target, method) as unknown[]) ?? [];
}

describe('DTO runtime metadata (ValidationPipe)', () => {
  it('AuthController methods carry their DTO classes as parameter types', () => {
    const proto = AuthController.prototype as object;
    expect(paramTypes(proto, 'register')[0]).toBe(RegisterDto);
    expect(paramTypes(proto, 'login')[0]).toBe(LoginDto);
    expect(paramTypes(proto, 'forgotPassword')[0]).toBe(ForgotPasswordDto);
    expect(paramTypes(proto, 'resetPassword')[0]).toBe(ResetPasswordDto);
    expect(paramTypes(proto, 'verifyEmail')[0]).toBe(VerifyEmailDto);
  });

  it('UsersController methods carry their DTO classes as parameter types', () => {
    const proto = UsersController.prototype as object;
    // updateMe(user, dto): the DTO is the second parameter.
    expect(paramTypes(proto, 'updateMe')[1]).toBe(UpdateProfileDto);
    // changePassword(user, session, dto, res): the DTO is third.
    expect(paramTypes(proto, 'changePassword')[2]).toBe(ChangePasswordDto);
    // requestDeletion(user, dto, res): the DTO is second.
    expect(paramTypes(proto, 'requestDeletion')[1]).toBe(RequestDeletionDto);
  });
});
