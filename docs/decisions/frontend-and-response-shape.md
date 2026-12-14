# Decision: frontend forms/data layer and success-response shape

Two deliberate deviations from the blueprint text, recorded so a
reviewer does not have to rediscover them.

## Forms and data fetching (blueprint §8)

The blueprint suggests React Hook Form + Zod for forms and
TanStack Query (or a small typed API client) for data fetching.
BorrowBox uses **plain controlled forms** with per-field error
state and a **small typed API client** (`apps/web/src/lib/api.ts`)
with explicit loading/error states per page.

Why: the form set is small and mostly simple (auth, listing,
booking request, report, review, admin actions); the server is
the validation authority and returns field-level `details` that
the forms render directly, so a client schema layer would
duplicate rules that must match the API anyway (and drift, as
the §13 minimums showed). The typed client keeps every request
and response shape in one reviewed file. If form complexity
grows (multi-step wizards, cross-field async validation),
revisit React Hook Form; nothing in the current structure
blocks it.

## Success-response envelope (blueprint §11.1)

The blueprint specifies `{ data, meta: { requestId } }` success
bodies and `{ data: [...], meta: { page, limit, total,
totalPages } }` pagination. The API instead returns the bare
resource (`{ id, title, … }`, `{ user: { … } }`) and
`{ items, page, limit, total, totalPages }` for pages. The
**error** shape matches §11.1 exactly (`{ statusCode, code,
message, requestId, details? }`) and every response carries
the `X-Request-Id` header.

Why it stays: the shape is internally consistent, fully
described by the OpenAPI success-response models, and consumed
by the web client and the whole test suite. Wrapping every
success body now would be a breaking contract change touching
all 84 operations for no functional gain. If a second client
or a public API version appears, introduce the envelope in
that version rather than mutating v1 under its consumers.

## Repository layout (blueprint §9.1)

Modules are flattened under `apps/api/src/<module>/` instead of
`apps/api/src/modules/<module>/`, there is no `packages/shared`,
and docs are organised by topic (`docs/database/`,
`docs/bookings/`, `docs/decisions/`, …) instead of
`docs/architecture` + `docs/api`. The API reference is the
generated OpenAPI document. This is cosmetic; the module
boundaries the blueprint cares about (one folder per domain,
DTOs, guards, serializers) are preserved.
