#!/usr/bin/env node
/**
 * Swagger/OpenAPI smoke check (correction E).
 *
 * Fetches /api/docs-json from a running built API and asserts the
 * document actually describes the API: real request/response
 * models (not empty schemas), security requirements on every
 * protected operation (and none on the public ones), the CSRF
 * header on mutations, multipart bodies on the upload endpoints,
 * and the shared ErrorResponse shape.
 *
 * Usage: node scripts/swagger-smoke.mjs [baseUrl]
 * Exit 0 when every check passes, 1 otherwise. Prints one line
 * per check so the gates evidence shows what was verified.
 */
const baseUrl = process.argv[2] ?? 'http://localhost:3000';

const PUBLIC_OPERATIONS = new Set([
  'GET /api/v1/health/live',
  'GET /api/v1/health/ready',
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/forgot-password',
  'POST /api/v1/auth/reset-password',
  'POST /api/v1/auth/verify-email',
  'GET /api/v1/categories',
  'GET /api/v1/listings',
  'GET /api/v1/listings/{slug}',
  'GET /api/v1/listings/{slug}/images/{imageId}',
  'GET /api/v1/listings/{id}/availability',
  'GET /api/v1/users/{id}/public',
  'GET /api/v1/users/{id}/avatar',
  'GET /api/v1/users/{id}/reviews',
]);

const MULTIPART_OPERATIONS = new Set([
  'POST /api/v1/listings/{id}/images',
  'POST /api/v1/users/me/avatar',
  'POST /api/v1/bookings/{id}/evidence',
  'POST /api/v1/reports/{id}/evidence',
]);

const failures = [];
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
}

const res = await fetch(`${baseUrl}/api/docs-json`);
check('docs-json returns 200', res.ok, `status ${res.status}`);
if (!res.ok) process.exit(1);
const doc = await res.json();

const paths = Object.entries(doc.paths ?? {});
check('paths present', paths.length >= 69, `${paths.length} paths`);

const schemas = doc.components?.schemas ?? {};
const withProps = Object.entries(schemas).filter(
  ([, s]) => s.properties && Object.keys(s.properties).length > 0,
);
check(
  'schemas have properties',
  withProps.length >= 20,
  `${withProps.length} of ${Object.keys(schemas).length} schemas have properties`,
);

function schemaProps(name) {
  return Object.keys(schemas[name]?.properties ?? {});
}
for (const [name, fields] of [
  ['RegisterDto', ['email', 'password', 'displayName', 'acceptTerms']],
  ['CreateBookingDto', ['startAt', 'endAt']],
  ['CreateListingDto', ['title', 'description', 'categoryId']],
]) {
  const props = schemaProps(name);
  check(
    `${name} documents ${fields.join(', ')}`,
    fields.every((f) => props.includes(f)),
    props.length > 0 ? props.join(', ') : 'schema missing or empty',
  );
}

const errorSchema = schemas.ErrorResponse;
check(
  'ErrorResponse schema exists with the shared shape',
  errorSchema !== undefined &&
    ['statusCode', 'code', 'message', 'requestId'].every((f) =>
      (errorSchema.required ?? []).includes(f),
    ),
  errorSchema === undefined ? 'missing' : `required: ${(errorSchema.required ?? []).join(', ')}`,
);

let operations = 0;
let secured = 0;
let publicSeen = 0;
let csrfMissing = [];
let multipartMissing = [];
let securityProblems = [];
for (const [path, pathItem] of paths) {
  for (const [method, op] of Object.entries(pathItem)) {
    if (typeof op !== 'object' || op === null) continue;
    operations += 1;
    const key = `${method.toUpperCase()} ${path}`;
    const isPublic = PUBLIC_OPERATIONS.has(key);
    const security = op.security ?? [];
    if (isPublic) {
      publicSeen += 1;
      if (security.length > 0) securityProblems.push(`${key} is public but declares security`);
    } else {
      const hasBoth =
        security.length === 1 &&
        security[0].borrowbox_session !== undefined &&
        security[0].borrowbox_csrf !== undefined;
      if (hasBoth) secured += 1;
      else securityProblems.push(`${key} lacks both cookie requirements`);
    }
    if (method.toUpperCase() !== 'get') {
      const params = op.parameters ?? [];
      if (!params.some((p) => p.name === 'x-csrf-token' && p.in === 'header')) {
        csrfMissing.push(key);
      }
    }
    if (MULTIPART_OPERATIONS.has(key)) {
      const consumes = op.requestBody?.content ?? {};
      if (consumes['multipart/form-data'] === undefined) multipartMissing.push(key);
    }
  }
}
check(
  'protected operations declare both cookies',
  securityProblems.length === 0,
  `${secured} secured, ${securityProblems.length} problems${securityProblems.length > 0 ? `: ${securityProblems.slice(0, 3).join('; ')}` : ''}`,
);
check(
  'public operations declare no security',
  publicSeen === PUBLIC_OPERATIONS.size,
  `${publicSeen} of ${PUBLIC_OPERATIONS.size} public operations seen`,
);
check(
  'mutations document the x-csrf-token header',
  csrfMissing.length === 0,
  csrfMissing.length > 0
    ? `missing on: ${csrfMissing.slice(0, 3).join(', ')}`
    : `${operations} operations checked`,
);
check(
  'upload endpoints consume multipart/form-data',
  multipartMissing.length === 0,
  multipartMissing.length > 0
    ? `missing on: ${multipartMissing.join(', ')}`
    : `${MULTIPART_OPERATIONS.size} endpoints`,
);

if (failures.length > 0) {
  console.error(`\nSWAGGER_SMOKE_FAIL: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nSWAGGER_SMOKE_OK');
