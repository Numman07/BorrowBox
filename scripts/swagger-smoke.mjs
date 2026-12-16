#!/usr/bin/env node
/**
 * Swagger/OpenAPI smoke check (correction E, follow-up §4).
 *
 * Fetches /api/docs-json from a running built API and asserts
 * the document actually describes the API:
 * - real request/response models (not empty schemas), with the
 *   actual success fields on login, listing search, booking
 *   detail and paged messages;
 * - security requirements matching the runtime guards: public
 *   operations declare none, optional-session reads declare
 *   anonymous-or-session, auth entry points declare the CSRF
 *   cookie only, protected reads the session cookie only, and
 *   mutations both cookies;
 * - the x-csrf-token header on every mutation and on no safe
 *   read;
 * - multipart bodies on the upload endpoints, image bodies on
 *   the file-delivery endpoints, and the shared ErrorResponse
 *   shape.
 *
 * Usage: node scripts/swagger-smoke.mjs [baseUrl]
 * Exit 0 when every check passes, 1 otherwise. Prints one line
 * per check so the gates evidence shows what was verified.
 */
const baseUrl = process.argv[2] ?? 'http://localhost:3000';

// No guards at runtime.
const PUBLIC_OPERATIONS = new Set([
  'GET /api/v1/health/live',
  'GET /api/v1/health/ready',
  'GET /api/v1/categories',
  'GET /api/v1/listings',
  'GET /api/v1/users/{id}/public',
  'GET /api/v1/users/{id}/avatar',
  'GET /api/v1/users/{id}/reviews',
  'GET /api/v1/users/{id}/listings',
  'GET /api/v1/settings/public',
]);

// OptionalSessionAuthGuard: anonymous or session.
const OPTIONAL_SESSION_OPERATIONS = new Set([
  'GET /api/v1/listings/{slug}',
  'GET /api/v1/listings/{slug}/images/{imageId}',
  'GET /api/v1/listings/{id}/availability',
]);

// CsrfGuard only (auth entry points).
const CSRF_ONLY_OPERATIONS = new Set([
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/forgot-password',
  'POST /api/v1/auth/reset-password',
  'POST /api/v1/auth/verify-email',
  'POST /api/v1/auth/confirm-email-change',
]);

const MULTIPART_OPERATIONS = new Set([
  'POST /api/v1/listings/{id}/images',
  'POST /api/v1/users/me/avatar',
  'POST /api/v1/bookings/{id}/evidence',
  'POST /api/v1/reports/{id}/evidence',
]);

// File delivery: image bytes, never JSON.
const IMAGE_OPERATIONS = new Set([
  'GET /api/v1/listings/{slug}/images/{imageId}',
  'GET /api/v1/users/{id}/avatar',
  'GET /api/v1/bookings/{id}/evidence/{attachmentId}',
  'GET /api/v1/reports/{id}/evidence/{attachmentId}',
  'GET /api/v1/admin/bookings/{id}/evidence/{attachmentId}',
]);

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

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
check('paths present', paths.length === 99, `${paths.length} paths`);

const schemas = doc.components?.schemas ?? {};
const withProps = Object.entries(schemas).filter(
  ([, s]) => s.properties && Object.keys(s.properties).length > 0,
);
check(
  'schemas have properties',
  withProps.length >= 60,
  `${withProps.length} of ${Object.keys(schemas).length} schemas have properties`,
);

function schemaProps(name) {
  return Object.keys(schemas[name]?.properties ?? {});
}
for (const [name, fields] of [
  ['RegisterDto', ['email', 'password', 'displayName', 'acceptTerms']],
  ['CreateBookingDto', ['startAt', 'endAt']],
  ['CreateListingDto', ['title', 'description', 'categoryId']],
  // Success payloads (follow-up §4): the actual fields returned.
  ['AuthUserResponseDto', ['user']],
  [
    'PrivateUserResponseDto',
    ['id', 'displayName', 'email', 'emailVerified', 'role', 'status', 'createdAt', 'profile'],
  ],
  ['PaginatedListingsResponseDto', ['items', 'page', 'limit', 'total', 'totalPages']],
  [
    'ListingSummaryResponseDto',
    [
      'id',
      'slug',
      'title',
      'optionalFee',
      'feeCurrency',
      'pickupArea',
      'category',
      'owner',
      'images',
    ],
  ],
  [
    'BookingDetailResponseDto',
    [
      'id',
      'listing',
      'owner',
      'borrower',
      'startAt',
      'endAt',
      'status',
      'events',
      'handover',
      'returnRecord',
      'disputes',
      'evidence',
    ],
  ],
  ['ConversationResponseDto', ['conversationId', 'messages', 'hasMore', 'oldestId', 'newestId']],
  ['ChatMessageResponseDto', ['id', 'conversationId', 'senderId', 'body', 'readAt', 'createdAt']],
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

function successSchemaRef(op) {
  for (const code of ['200', '201']) {
    const content = op.responses?.[code]?.content?.['application/json'];
    if (content?.schema?.$ref) return content.schema.$ref;
    if (content?.schema?.type === 'array') return 'array';
  }
  return null;
}

let operations = 0;
let secured = 0;
let publicSeen = 0;
const csrfMissing = [];
const csrfOnSafeRead = [];
const multipartMissing = [];
const imageMissing = [];
const securityProblems = [];
const successMissing = [];
for (const [path, pathItem] of paths) {
  for (const [method, op] of Object.entries(pathItem)) {
    if (typeof op !== 'object' || op === null) continue;
    operations += 1;
    const upper = method.toUpperCase();
    const key = `${upper} ${path}`;
    const isMutating = MUTATING_METHODS.has(upper);
    const security = op.security ?? [];
    const declares = (name) => security.some((entry) => entry[name] !== undefined);

    if (PUBLIC_OPERATIONS.has(key)) {
      publicSeen += 1;
      if (security.length > 0) securityProblems.push(`${key} is public but declares security`);
    } else {
      secured += 1;
      if (OPTIONAL_SESSION_OPERATIONS.has(key)) {
        const anonymousOrSession =
          security.length === 2 &&
          Object.keys(security[0]).length === 0 &&
          declares('borrowbox_session') &&
          !declares('borrowbox_csrf');
        if (!anonymousOrSession) {
          securityProblems.push(`${key} must declare anonymous-or-session`);
        }
      } else if (CSRF_ONLY_OPERATIONS.has(key)) {
        if (!(
          security.length === 1 &&
          declares('borrowbox_csrf') &&
          !declares('borrowbox_session')
        )) {
          securityProblems.push(`${key} must declare the CSRF cookie only`);
        }
      } else if (isMutating) {
        if (!(
          security.length === 1 &&
          declares('borrowbox_session') &&
          declares('borrowbox_csrf')
        )) {
          securityProblems.push(`${key} must declare both cookies`);
        }
      } else if (!(
        security.length === 1 &&
        declares('borrowbox_session') &&
        !declares('borrowbox_csrf')
      )) {
        securityProblems.push(`${key} must declare the session cookie only`);
      }
    }

    const params = op.parameters ?? [];
    const hasCsrfHeader = params.some((p) => p.name === 'x-csrf-token' && p.in === 'header');
    if (isMutating && !hasCsrfHeader) csrfMissing.push(key);
    if (!isMutating && hasCsrfHeader) csrfOnSafeRead.push(key);

    if (MULTIPART_OPERATIONS.has(key)) {
      const consumes = op.requestBody?.content ?? {};
      if (consumes['multipart/form-data'] === undefined) multipartMissing.push(key);
    }
    if (IMAGE_OPERATIONS.has(key)) {
      const produces = op.responses?.['200']?.content ?? {};
      if (produces['image/jpeg'] === undefined) imageMissing.push(key);
    } else if (successSchemaRef(op) === null) {
      successMissing.push(key);
    }
  }
}
check('operations present', operations === 116, `${operations} operations`);
check(
  'security declarations match the runtime guards',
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
  csrfMissing.length > 0 ? `missing on: ${csrfMissing.slice(0, 3).join(', ')}` : 'all mutations',
);
check(
  'safe reads do not document the x-csrf-token header',
  csrfOnSafeRead.length === 0,
  csrfOnSafeRead.length > 0
    ? `wrongly on: ${csrfOnSafeRead.slice(0, 3).join(', ')}`
    : 'no safe read',
);
check(
  'upload endpoints consume multipart/form-data',
  multipartMissing.length === 0,
  multipartMissing.length > 0
    ? `missing on: ${multipartMissing.join(', ')}`
    : `${MULTIPART_OPERATIONS.size} endpoints`,
);
check(
  'file endpoints produce image bodies',
  imageMissing.length === 0,
  imageMissing.length > 0
    ? `missing on: ${imageMissing.join(', ')}`
    : `${IMAGE_OPERATIONS.size} endpoints`,
);
check(
  'every JSON operation documents a concrete success schema',
  successMissing.length === 0,
  successMissing.length > 0
    ? `missing on: ${successMissing.slice(0, 3).join(', ')}`
    : 'all operations',
);

if (failures.length > 0) {
  console.error(`\nSWAGGER_SMOKE_FAIL: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nSWAGGER_SMOKE_OK');
