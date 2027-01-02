import { validate } from 'class-validator';
import { RegisterDto, ResetPasswordDto } from './dto/auth.dto';
import { ChangePasswordDto } from '../users/dto/users.dto';
import { missingPasswordRequirements } from './password-strength.validator';

describe('password strength', () => {
  it('lists every missing requirement', () => {
    expect(missingPasswordRequirements('abcdefgh')).toEqual([
      'an uppercase letter',
      'a number',
      'a special character',
    ]);
    expect(missingPasswordRequirements('ABCDEFGH')).toEqual([
      'a lowercase letter',
      'a number',
      'a special character',
    ]);
    expect(missingPasswordRequirements('Abcdefgh')).toEqual(['a number', 'a special character']);
    expect(missingPasswordRequirements('Abcdefg1')).toEqual(['a special character']);
    expect(missingPasswordRequirements('Abcdefg!')).toEqual(['a number']);
    expect(missingPasswordRequirements('Abcdef1!')).toEqual([]);
  });

  it.each([
    [
      'register',
      () =>
        Object.assign(new RegisterDto(), {
          displayName: 'Test User',
          email: 'test@example.com',
          password: 'onlylowercase',
          acceptTerms: true,
        }),
      'password',
    ],
    [
      'reset',
      () =>
        Object.assign(new ResetPasswordDto(), {
          token: 'token',
          newPassword: 'ONLYUPPERCASE1!',
        }),
      'newPassword',
    ],
    [
      'change',
      () =>
        Object.assign(new ChangePasswordDto(), {
          currentPassword: 'whatever',
          newPassword: 'NoNumberHere!',
        }),
      'newPassword',
    ],
  ])('rejects a weak %s password with a field message', async (_name, make, field) => {
    const errors = await validate(make());
    const fieldError = errors.find((e) => e.property === field);
    expect(fieldError).toBeDefined();
    expect(Object.values(fieldError?.constraints ?? {}).join(' ')).toMatch(/must include/);
  });

  it('accepts a strong register password', async () => {
    const dto = Object.assign(new RegisterDto(), {
      displayName: 'Test User',
      email: 'test@example.com',
      password: 'StrongPass1!',
      acceptTerms: true,
    });
    expect(await validate(dto)).toEqual([]);
  });
});
