import { validateEnv } from './env.validation';

/**
 * Phase 3 environment rules (blueprint §5.1, §12.1): the email
 * provider default, the production refusal of the local outbox,
 * SMTP requirements, and the session TTL.
 */
const validBase: Record<string, unknown> = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://borrowbox:borrowbox@localhost:5432/borrowbox',
  SESSION_SECRET: 'dev-secret-that-is-long-enough-here',
  EMAIL_PROVIDER: 'disabled',
};

describe('validateEnv — Phase 3 email and session rules', () => {
  it('defaults EMAIL_PROVIDER to local outside production', () => {
    const { EMAIL_PROVIDER: _removed, ...rest } = validBase;
    expect(validateEnv(rest).EMAIL_PROVIDER).toBe('local');
    expect(validateEnv({ ...rest, NODE_ENV: 'test' }).EMAIL_PROVIDER).toBe('local');
  });

  it('defaults EMAIL_PROVIDER to disabled in production', () => {
    const { EMAIL_PROVIDER: _removed, ...rest } = validBase;
    expect(
      validateEnv({
        ...rest,
        NODE_ENV: 'production',
        SESSION_SECRET: 'a-production-secret-that-is-long-enough-1234',
      }).EMAIL_PROVIDER,
    ).toBe('disabled');
  });

  it('refuses the local provider in production', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'local',
        SESSION_SECRET: 'a-production-secret-that-is-long-enough-1234',
      }),
    ).toThrow(/EMAIL_PROVIDER=local is a development-only method/);
  });

  it('rejects an unknown EMAIL_PROVIDER', () => {
    expect(() => validateEnv({ ...validBase, EMAIL_PROVIDER: 'sendgrid' })).toThrow(
      /EMAIL_PROVIDER must be one of: disabled, local, smtp, brevo, mailjet, mailersend/,
    );
  });

  it('requires SMTP_HOST when EMAIL_PROVIDER=smtp', () => {
    expect(() => validateEnv({ ...validBase, EMAIL_PROVIDER: 'smtp' })).toThrow(
      /SMTP_HOST is required when EMAIL_PROVIDER=smtp/,
    );
    expect(
      validateEnv({ ...validBase, EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.example.org' })
        .SMTP_HOST,
    ).toBe('smtp.example.org');
  });

  it('defaults SMTP_PORT to 587 and accepts an explicit port', () => {
    expect(
      validateEnv({ ...validBase, EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.example.org' })
        .SMTP_PORT,
    ).toBe(587);
    expect(
      validateEnv({
        ...validBase,
        EMAIL_PROVIDER: 'smtp',
        SMTP_HOST: 'smtp.example.org',
        SMTP_PORT: '465',
      }).SMTP_PORT,
    ).toBe(465);
  });

  it('requires SMTP_USER and SMTP_PASS to be set together', () => {
    expect(() => validateEnv({ ...validBase, SMTP_USER: 'user' })).toThrow(
      /SMTP_USER and SMTP_PASS must be set together/,
    );
    expect(() => validateEnv({ ...validBase, SMTP_PASS: 'pass' })).toThrow(
      /SMTP_USER and SMTP_PASS must be set together/,
    );
    expect(validateEnv({ ...validBase, SMTP_USER: 'user', SMTP_PASS: 'pass' }).SMTP_USER).toBe(
      'user',
    );
  });

  it('defaults MAIL_OUTBOX_DIR and SESSION_TTL_DAYS', () => {
    const env = validateEnv(validBase);
    expect(env.MAIL_OUTBOX_DIR.endsWith('uploads/outbox')).toBe(true);
    expect(env.SESSION_TTL_DAYS).toBe(7);
  });

  it('rejects a non-positive SESSION_TTL_DAYS', () => {
    expect(() => validateEnv({ ...validBase, SESSION_TTL_DAYS: '0' })).toThrow(
      /SESSION_TTL_DAYS must be a positive integer/,
    );
    expect(() => validateEnv({ ...validBase, SESSION_TTL_DAYS: '-3' })).toThrow(
      /SESSION_TTL_DAYS must be a positive integer/,
    );
    expect(validateEnv({ ...validBase, SESSION_TTL_DAYS: '14' }).SESSION_TTL_DAYS).toBe(14);
  });
});
