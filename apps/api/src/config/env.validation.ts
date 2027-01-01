/**
 * Environment validation (blueprint §17.2).
 * The application fails fast at startup with a clear list of problems
 * instead of running with missing or unsafe configuration.
 *
 * Security rules for this file:
 * - Validation errors name the variable and the rule only. They never
 *   include the supplied value, so a secret can never leak through an
 *   error message, a log line or a startup crash report.
 * - SESSION_SECRET placeholders and whitespace-only secrets are rejected.
 * - DATABASE_URL is parsed as a URL, not matched by prefix, so incomplete
 *   connection strings (missing user, host or database) are rejected.
 * - WEB_ORIGIN must be a bare http(s) origin: no credentials, no path,
 *   no query string, no fragment.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/** Resolve a relative path against the repository root (the
 * folder whose package.json declares workspaces), never the
 * process cwd: API workspace commands run in apps/api, and
 * uploads must land in one shared place for the API, seed,
 * background tasks and backup (review batch 1). */
export function resolveFromRepoRoot(value: string): string {
  if (isAbsolute(value)) return value;
  let dir = process.cwd();
  for (let depth = 0; depth < 6; depth += 1) {
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        const parsed = JSON.parse(readFileSync(pkg, 'utf8')) as { workspaces?: unknown };
        if (parsed.workspaces !== undefined) return resolve(dir, value);
      } catch {
        /* keep walking */
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(process.cwd(), value);
}

export interface Env {
  NODE_ENV: 'development' | 'test' | 'production';
  /** Bind address. Loopback by default (Phase 11-14 S1): the
   * local project must never expose personal data on the LAN
   * unless the owner explicitly configures another host. */
  HOST: string;
  /** 1 when exactly one trusted reverse proxy sits in front
   * (hosted deployment), so rate limiting sees real client IPs.
   * 0 locally; never enable without a proxy you control. */
  TRUST_PROXY: number;
  PORT: number;
  WEB_ORIGIN: string;
  DATABASE_URL: string;
  SESSION_SECRET: string;
  UPLOAD_DIR: string;
  /** Image storage backend. `local` writes under UPLOAD_DIR
   * (development/tests). `supabase` stores images in a private
   * Supabase Storage bucket so uploads survive hosts with an
   * ephemeral disk; bytes are still served only through the
   * authorized API routes. */
  STORAGE_DRIVER: 'local' | 'supabase';
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  SUPABASE_STORAGE_BUCKET: string;
  MAX_UPLOAD_BYTES: number;
  MAX_IMAGES_PER_LISTING: number;
  BOOKING_MAX_DAYS: number;
  EMAIL_PROVIDER: string;
  EMAIL_FROM: string;
  // Phase 3 — authentication (blueprint §5.1, §12.1).
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_USER: string;
  SMTP_PASS: string;
  BREVO_API_KEY: string;
  MAILJET_API_KEY: string;
  MAILJET_SECRET_KEY: string;
  MAILERSEND_API_KEY: string;
  MAIL_OUTBOX_DIR: string;
  SESSION_TTL_DAYS: number;
  /** Base64 32-byte key encrypting MFA TOTP secrets at rest.
   * Empty means MFA enrollment is unavailable (explicit, never
   * a silent plaintext fallback). */
  MFA_ENCRYPTION_KEY: string;
}

/** Email providers (blueprint §5.1). `local` writes verification and
 * reset emails to a local outbox directory — a safe development-only
 * method that is never enabled in production. */
const VALID_EMAIL_PROVIDERS = [
  'disabled',
  'local',
  'smtp',
  'brevo',
  'mailjet',
  'mailersend',
] as const;

const VALID_NODE_ENVS = ['development', 'test', 'production'] as const;

const VALID_STORAGE_DRIVERS = ['local', 'supabase'] as const;

/** Minimum SESSION_SECRET length enforced in production. */
const PRODUCTION_MIN_SECRET_LENGTH = 32;

/**
 * Case-insensitive substrings that mark a secret as a placeholder.
 * Checked in production only, so local development and CI test secrets
 * (which are clearly labelled test values) are unaffected.
 */
const PLACEHOLDER_SECRET_MARKERS = [
  'replace_with',
  'changeme',
  'change_me',
  'placeholder',
  'your-secret',
  'your_secret',
  'example',
  'secret-here',
  'todo',
] as const;

function isPlaceholderSecret(secret: string): boolean {
  const lowered = secret.toLowerCase();
  return PLACEHOLDER_SECRET_MARKERS.some((marker) => lowered.includes(marker));
}

function parsePort(raw: string | undefined): number | null {
  if (raw === undefined || raw === '') return 3000;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  return n;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number | null {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

/** Returns an error message, or null when the value is a usable origin. */
function validateWebOrigin(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'WEB_ORIGIN must be a valid URL';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'WEB_ORIGIN must use http:// or https://';
  }
  if (url.username !== '' || url.password !== '') {
    return 'WEB_ORIGIN must not contain credentials';
  }
  if (url.pathname !== '/' && url.pathname !== '') {
    return 'WEB_ORIGIN must be an origin without a path';
  }
  if (url.search !== '') {
    return 'WEB_ORIGIN must not contain a query string';
  }
  if (url.hash !== '') {
    return 'WEB_ORIGIN must not contain a fragment';
  }
  return null;
}

/** Returns an error message, or null when the value is a complete URL. */
function validateDatabaseUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'DATABASE_URL must be a valid URL';
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    return 'DATABASE_URL must use the postgres:// or postgresql:// protocol';
  }
  if (url.hostname === '') {
    return 'DATABASE_URL must include a database host';
  }
  if (url.username === '') {
    return 'DATABASE_URL must include a database user';
  }
  const database = url.pathname.replace(/^\/+/, '');
  if (database === '' || database.includes('/')) {
    return 'DATABASE_URL must include a database name';
  }
  return null;
}

export function validateEnv(config: Record<string, unknown>): Env {
  const errors: string[] = [];
  const get = (key: string): string | undefined => {
    const v = config[key];
    return typeof v === 'string' && v !== '' ? v : undefined;
  };

  const nodeEnvRaw = get('NODE_ENV') ?? 'development';
  if (!VALID_NODE_ENVS.includes(nodeEnvRaw as (typeof VALID_NODE_ENVS)[number])) {
    errors.push(`NODE_ENV must be one of: ${VALID_NODE_ENVS.join(', ')}`);
  }
  const nodeEnv = nodeEnvRaw as Env['NODE_ENV'];

  const port = parsePort(get('PORT'));
  if (port === null) errors.push('PORT must be an integer between 1 and 65535');

  const host = get('HOST') ?? '127.0.0.1';
  if (!/^[A-Za-z0-9._:-]+$/.test(host)) {
    errors.push('HOST must be a hostname or IP address');
  }

  const webOrigin = get('WEB_ORIGIN') ?? 'http://localhost:5173';
  const webOriginError = validateWebOrigin(webOrigin);
  if (webOriginError !== null) errors.push(webOriginError);
  // Normalize so a trailing slash (or default port, etc.) can never
  // make the CORS origin mismatch what the browser sends.
  const normalizedWebOrigin = webOriginError === null ? new URL(webOrigin).origin : webOrigin;

  const databaseUrl = get('DATABASE_URL');
  if (!databaseUrl) {
    errors.push('DATABASE_URL is required');
  } else {
    const databaseUrlError = validateDatabaseUrl(databaseUrl);
    if (databaseUrlError !== null) errors.push(databaseUrlError);
  }

  const sessionSecret = get('SESSION_SECRET');
  if (!sessionSecret) {
    errors.push('SESSION_SECRET is required');
  } else if (sessionSecret.trim().length === 0) {
    errors.push('SESSION_SECRET must not be empty or whitespace only');
  } else if (sessionSecret !== sessionSecret.trim()) {
    errors.push('SESSION_SECRET must not contain leading or trailing whitespace');
  } else if (nodeEnv === 'production' && sessionSecret.length < PRODUCTION_MIN_SECRET_LENGTH) {
    errors.push(
      `SESSION_SECRET must be at least ${PRODUCTION_MIN_SECRET_LENGTH} characters in production`,
    );
  } else if (nodeEnv === 'production' && isPlaceholderSecret(sessionSecret)) {
    errors.push('SESSION_SECRET must not be a placeholder value in production');
  }

  const maxUploadBytes = parsePositiveInt(get('MAX_UPLOAD_BYTES'), 5242880);
  if (maxUploadBytes === null) errors.push('MAX_UPLOAD_BYTES must be a positive integer');

  const maxImages = parsePositiveInt(get('MAX_IMAGES_PER_LISTING'), 8);
  if (maxImages === null) errors.push('MAX_IMAGES_PER_LISTING must be a positive integer');

  const bookingMaxDays = parsePositiveInt(get('BOOKING_MAX_DAYS'), 30);
  if (bookingMaxDays === null) errors.push('BOOKING_MAX_DAYS must be a positive integer');

  // Phase 3 — email provider (blueprint §5.1). Default is the safe
  // local outbox outside production; production defaults to disabled
  // (no email is sent unless SMTP is explicitly configured). The
  // local provider is refused in production: it would write
  // verification links to disk, which is a development-only method.
  const emailProviderRaw =
    get('EMAIL_PROVIDER') ?? (nodeEnv === 'production' ? 'disabled' : 'local');
  if (!VALID_EMAIL_PROVIDERS.includes(emailProviderRaw as (typeof VALID_EMAIL_PROVIDERS)[number])) {
    errors.push(`EMAIL_PROVIDER must be one of: ${VALID_EMAIL_PROVIDERS.join(', ')}`);
  }
  const emailProvider = emailProviderRaw;
  if (nodeEnv === 'production' && emailProvider === 'local') {
    errors.push(
      'EMAIL_PROVIDER=local is a development-only method and is never enabled in production',
    );
  }

  const smtpHost = get('SMTP_HOST') ?? '';
  const smtpPort = parsePort(get('SMTP_PORT') ?? '587');
  if (smtpPort === null) errors.push('SMTP_PORT must be an integer between 1 and 65535');
  const smtpUser = get('SMTP_USER') ?? '';
  const smtpPass = get('SMTP_PASS') ?? '';
  if (emailProvider === 'smtp' && smtpHost === '') {
    errors.push('SMTP_HOST is required when EMAIL_PROVIDER=smtp');
  }
  const brevoApiKey = get('BREVO_API_KEY') ?? '';
  if (emailProvider === 'brevo' && brevoApiKey === '') {
    errors.push('BREVO_API_KEY is required when EMAIL_PROVIDER=brevo');
  }
  const mailersendApiKey = get('MAILERSEND_API_KEY') ?? '';
  if (emailProvider === 'mailersend' && mailersendApiKey === '') {
    errors.push('MAILERSEND_API_KEY is required when EMAIL_PROVIDER=mailersend');
  }
  const mailjetApiKey = get('MAILJET_API_KEY') ?? '';
  const mailjetSecretKey = get('MAILJET_SECRET_KEY') ?? '';
  if (emailProvider === 'mailjet' && (mailjetApiKey === '' || mailjetSecretKey === '')) {
    errors.push('MAILJET_API_KEY and MAILJET_SECRET_KEY are required when EMAIL_PROVIDER=mailjet');
  }
  if ((smtpUser === '') !== (smtpPass === '')) {
    errors.push('SMTP_USER and SMTP_PASS must be set together');
  }

  const storageDriverRaw = get('STORAGE_DRIVER') ?? 'local';
  if (!VALID_STORAGE_DRIVERS.includes(storageDriverRaw as (typeof VALID_STORAGE_DRIVERS)[number])) {
    errors.push(`STORAGE_DRIVER must be one of: ${VALID_STORAGE_DRIVERS.join(', ')}`);
  }
  const storageDriver = storageDriverRaw as Env['STORAGE_DRIVER'];
  const supabaseUrl = (get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  const supabaseServiceRoleKey = get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const supabaseStorageBucket = get('SUPABASE_STORAGE_BUCKET') ?? 'borrowbox';
  if (storageDriver === 'supabase' && (supabaseUrl === '' || supabaseServiceRoleKey === '')) {
    errors.push(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when STORAGE_DRIVER=supabase',
    );
  }

  const mailOutboxDir = resolveFromRepoRoot(get('MAIL_OUTBOX_DIR') ?? './uploads/outbox');

  const sessionTtlDays = parsePositiveInt(get('SESSION_TTL_DAYS'), 7);
  if (sessionTtlDays === null) errors.push('SESSION_TTL_DAYS must be a positive integer');

  const mfaEncryptionKey = get('MFA_ENCRYPTION_KEY') ?? '';
  if (mfaEncryptionKey !== '') {
    let keyBytes: number;
    try {
      keyBytes = Buffer.from(mfaEncryptionKey, 'base64').length;
    } catch {
      keyBytes = 0;
    }
    if (keyBytes !== 32) {
      errors.push('MFA_ENCRYPTION_KEY must be base64 for exactly 32 bytes');
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid environment configuration:\n- ${errors.join('\n- ')}`);
  }

  return {
    NODE_ENV: nodeEnv,
    HOST: host,
    TRUST_PROXY: get('TRUST_PROXY') === '1' ? 1 : 0,
    PORT: port as number,
    WEB_ORIGIN: normalizedWebOrigin,
    DATABASE_URL: databaseUrl as string,
    SESSION_SECRET: sessionSecret as string,
    UPLOAD_DIR: resolveFromRepoRoot(get('UPLOAD_DIR') ?? './uploads'),
    STORAGE_DRIVER: storageDriver,
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: supabaseServiceRoleKey,
    SUPABASE_STORAGE_BUCKET: supabaseStorageBucket,
    MAX_UPLOAD_BYTES: maxUploadBytes as number,
    MAX_IMAGES_PER_LISTING: maxImages as number,
    BOOKING_MAX_DAYS: bookingMaxDays as number,
    EMAIL_PROVIDER: emailProvider,
    EMAIL_FROM: get('EMAIL_FROM') ?? '',
    SMTP_HOST: smtpHost,
    SMTP_PORT: smtpPort as number,
    SMTP_USER: smtpUser,
    SMTP_PASS: smtpPass,
    BREVO_API_KEY: brevoApiKey,
    MAILJET_API_KEY: mailjetApiKey,
    MAILJET_SECRET_KEY: mailjetSecretKey,
    MAILERSEND_API_KEY: mailersendApiKey,
    MAIL_OUTBOX_DIR: mailOutboxDir,
    SESSION_TTL_DAYS: sessionTtlDays as number,
    MFA_ENCRYPTION_KEY: mfaEncryptionKey,
  };
}
