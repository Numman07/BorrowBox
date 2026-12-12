import { validateEnv } from './env.validation';

const validBase: Record<string, unknown> = {
  NODE_ENV: 'development',
  PORT: '3000',
  WEB_ORIGIN: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://borrowbox:borrowbox@localhost:5432/borrowbox',
  SESSION_SECRET: 'dev-secret-that-is-long-enough-here',
  UPLOAD_DIR: './uploads',
  MAX_UPLOAD_BYTES: '5242880',
  MAX_IMAGES_PER_LISTING: '8',
  BOOKING_MAX_DAYS: '30',
  EMAIL_PROVIDER: 'disabled',
  EMAIL_FROM: '',
};

describe('validateEnv', () => {
  it('accepts a valid configuration and applies defaults', () => {
    const env = validateEnv({ ...validBase });
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.WEB_ORIGIN).toBe('http://localhost:5173');
    expect(env.DATABASE_URL).toBe('postgresql://borrowbox:borrowbox@localhost:5432/borrowbox');
    expect(env.MAX_UPLOAD_BYTES).toBe(5242880);
    expect(env.EMAIL_PROVIDER).toBe('disabled');
  });

  it('applies defaults when optional values are absent', () => {
    const env = validateEnv({
      DATABASE_URL: validBase['DATABASE_URL'],
      SESSION_SECRET: validBase['SESSION_SECRET'],
    });
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.WEB_ORIGIN).toBe('http://localhost:5173');
    expect(env.MAX_IMAGES_PER_LISTING).toBe(8);
    expect(env.BOOKING_MAX_DAYS).toBe(30);
  });

  it('rejects a missing DATABASE_URL', () => {
    const { DATABASE_URL: _removed, ...rest } = validBase;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL is required/);
  });

  it('rejects a non-PostgreSQL DATABASE_URL', () => {
    expect(() =>
      validateEnv({ ...validBase, DATABASE_URL: 'mysql://user:pass@localhost/db' }),
    ).toThrow(/must use the postgres:\/\/ or postgresql:\/\/ protocol/);
  });

  it('rejects a missing SESSION_SECRET', () => {
    const { SESSION_SECRET: _removed, ...rest } = validBase;
    expect(() => validateEnv(rest)).toThrow(/SESSION_SECRET is required/);
  });

  it('rejects an invalid PORT', () => {
    expect(() => validateEnv({ ...validBase, PORT: 'not-a-number' })).toThrow(
      /PORT must be an integer/,
    );
    expect(() => validateEnv({ ...validBase, PORT: '0' })).toThrow(/PORT must be an integer/);
    expect(() => validateEnv({ ...validBase, PORT: '70000' })).toThrow(/PORT must be an integer/);
  });

  it('rejects an invalid NODE_ENV', () => {
    expect(() => validateEnv({ ...validBase, NODE_ENV: 'staging' })).toThrow(
      /NODE_ENV must be one of/,
    );
  });

  it('rejects an invalid WEB_ORIGIN', () => {
    expect(() => validateEnv({ ...validBase, WEB_ORIGIN: 'not a url' })).toThrow(
      /WEB_ORIGIN must be a valid URL/,
    );
  });

  it('rejects a short SESSION_SECRET in production', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        NODE_ENV: 'production',
        SESSION_SECRET: 'too-short',
      }),
    ).toThrow(/at least 32 characters in production/);
  });

  it('accepts a 32+ character SESSION_SECRET in production', () => {
    const env = validateEnv({
      ...validBase,
      NODE_ENV: 'production',
      SESSION_SECRET: 'a'.repeat(32),
    });
    expect(env.NODE_ENV).toBe('production');
  });

  it('rejects non-positive MAX_UPLOAD_BYTES', () => {
    expect(() => validateEnv({ ...validBase, MAX_UPLOAD_BYTES: '0' })).toThrow(
      /MAX_UPLOAD_BYTES must be a positive integer/,
    );
  });
});

describe('validateEnv — SESSION_SECRET hardening', () => {
  it('rejects the documented placeholder secret in production', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        NODE_ENV: 'production',
        SESSION_SECRET: 'replace_with_long_random_secret_at_least_32_chars',
      }),
    ).toThrow(/must not be a placeholder value in production/);
  });

  it('rejects other placeholder-style secrets in production', () => {
    for (const secret of [
      'changeme-please-1234567890abcdef',
      'CHANGE_ME_1234567890abcdef123456',
      'my-placeholder-secret-1234567890',
      'todo-replace-this-secret-12345678',
    ]) {
      expect(() =>
        validateEnv({ ...validBase, NODE_ENV: 'production', SESSION_SECRET: secret }),
      ).toThrow(/must not be a placeholder value in production/);
    }
  });

  it('does not apply the placeholder rule outside production', () => {
    const env = validateEnv({
      ...validBase,
      NODE_ENV: 'development',
      SESSION_SECRET: 'replace_with_long_random_secret_at_least_32_chars',
    });
    expect(env.NODE_ENV).toBe('development');
  });

  it('rejects a whitespace-only secret', () => {
    expect(() => validateEnv({ ...validBase, SESSION_SECRET: '   ' })).toThrow(
      /must not be empty or whitespace only/,
    );
  });

  it('rejects a secret with leading or trailing whitespace', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        SESSION_SECRET: '  a-valid-looking-secret-that-is-long-enough  ',
      }),
    ).toThrow(/must not contain leading or trailing whitespace/);
  });

  it('still enforces the production minimum length', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        NODE_ENV: 'production',
        SESSION_SECRET: 'short-but-not-a-placeholder',
      }),
    ).toThrow(/at least 32 characters in production/);
  });
});

describe('validateEnv — DATABASE_URL parsing', () => {
  it('rejects a connection string without a user', () => {
    expect(() =>
      validateEnv({ ...validBase, DATABASE_URL: 'postgresql://localhost:5432/borrowbox' }),
    ).toThrow(/must include a database user/);
  });

  it('rejects a connection string with an empty host', () => {
    expect(() =>
      validateEnv({ ...validBase, DATABASE_URL: 'postgresql://borrowbox@/borrowbox' }),
    ).toThrow(/DATABASE_URL must be a valid URL/);
  });

  it('rejects a connection string without a database name', () => {
    for (const url of [
      'postgresql://borrowbox:pass@localhost:5432/',
      'postgresql://borrowbox:pass@localhost:5432',
    ]) {
      expect(() => validateEnv({ ...validBase, DATABASE_URL: url })).toThrow(
        /must include a database name/,
      );
    }
  });

  it('rejects a connection string with more than a database name in the path', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        DATABASE_URL: 'postgresql://borrowbox:pass@localhost:5432/borrowbox/extra',
      }),
    ).toThrow(/must include a database name/);
  });

  it('rejects a malformed connection string', () => {
    expect(() => validateEnv({ ...validBase, DATABASE_URL: 'not a url at all' })).toThrow(
      /DATABASE_URL must be a valid URL/,
    );
  });

  it('accepts a complete URL with a percent-encoded password', () => {
    const env = validateEnv({
      ...validBase,
      DATABASE_URL: 'postgresql://borrowbox:p%40ss%3Aw0rd@localhost:5432/borrowbox',
    });
    expect(env.DATABASE_URL).toBe('postgresql://borrowbox:p%40ss%3Aw0rd@localhost:5432/borrowbox');
  });

  it('accepts the postgres:// scheme', () => {
    const env = validateEnv({
      ...validBase,
      DATABASE_URL: 'postgres://borrowbox:pass@localhost:5432/borrowbox',
    });
    expect(env.DATABASE_URL).toBe('postgres://borrowbox:pass@localhost:5432/borrowbox');
  });
});

describe('validateEnv — WEB_ORIGIN restrictions', () => {
  it('rejects an origin containing credentials', () => {
    expect(() =>
      validateEnv({ ...validBase, WEB_ORIGIN: 'http://user:pass@localhost:5173' }),
    ).toThrow(/must not contain credentials/);
  });

  it('rejects an origin with a non-root path', () => {
    expect(() => validateEnv({ ...validBase, WEB_ORIGIN: 'http://localhost:5173/app' })).toThrow(
      /must be an origin without a path/,
    );
  });

  it('rejects an origin with a query string', () => {
    expect(() =>
      validateEnv({ ...validBase, WEB_ORIGIN: 'http://localhost:5173/?next=/admin' }),
    ).toThrow(/must not contain a query string/);
  });

  it('rejects an origin with a fragment', () => {
    expect(() => validateEnv({ ...validBase, WEB_ORIGIN: 'http://localhost:5173/#top' })).toThrow(
      /must not contain a fragment/,
    );
  });

  it('rejects a non-HTTP(S) origin', () => {
    expect(() => validateEnv({ ...validBase, WEB_ORIGIN: 'ftp://localhost:5173' })).toThrow(
      /must use http:\/\/ or https:\/\//,
    );
  });

  it('accepts an https origin with an explicit port', () => {
    const env = validateEnv({ ...validBase, WEB_ORIGIN: 'https://borrowbox.example:8443' });
    expect(env.WEB_ORIGIN).toBe('https://borrowbox.example:8443');
  });

  it('accepts a bare origin with a trailing slash and normalizes it away', () => {
    const env = validateEnv({ ...validBase, WEB_ORIGIN: 'http://localhost:5173/' });
    expect(env.WEB_ORIGIN).toBe('http://localhost:5173');
  });
});

describe('validateEnv — error messages never expose secrets', () => {
  it('does not include the rejected secret in the error', () => {
    const distinctive = 'replace_with-DISTINCTIVE-9876543210';
    try {
      validateEnv({
        ...validBase,
        NODE_ENV: 'production',
        SESSION_SECRET: distinctive,
      });
      throw new Error('validateEnv should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain('DISTINCTIVE-9876543210');
      expect((err as Error).message).not.toContain(distinctive);
    }
  });

  it('does not include the database password in the error', () => {
    const distinctivePassword = 'DISTINCTIVE-PW-9876543210';
    try {
      validateEnv({
        ...validBase,
        DATABASE_URL: `postgresql://borrowbox:${distinctivePassword}@localhost:5432/`,
      });
      throw new Error('validateEnv should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain(distinctivePassword);
    }
  });

  it('does not include origin credentials in the error', () => {
    try {
      validateEnv({
        ...validBase,
        WEB_ORIGIN: 'http://user:DISTINCTIVE-PW-9876543210@localhost:5173',
      });
      throw new Error('validateEnv should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain('DISTINCTIVE-PW-9876543210');
    }
  });
});
