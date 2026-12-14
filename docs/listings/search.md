# Listing search (Phase 4)

Blueprint §5.3, §11.3. Public search over published listings only.
Draft, paused, archived, under-review and removed listings never
appear in search results or in direct access for non-owners.

## Full-text search

PostgreSQL full-text search over `title` + `description`, ranked by
relevance. The index is a hand-written GIN index, because Prisma's
`@@fulltext` is not supported on the PostgreSQL connector (Prisma
6.19.3 `prisma validate` rejects it):

```sql
-- migration 20261213003000_add_listing_fulltext_index
CREATE INDEX "listings_title_description_fts_idx"
  ON "listings"
  USING GIN (to_tsvector('english', "title" || ' ' || "description"));
```

The Prisma `search` filter and `_relevance` ordering need the
preview feature, enabled in `schema.prisma`:

```prisma
generator client {
  provider        = "prisma-client-js"
  previewFeatures = ["fullTextSearchPostgres"]
}
```

Preview-feature risk: the filter shape could change in a future
Prisma major. It is pinned to Prisma 6.19.3 and covered by the
listings e2e search tests, so an upgrade that breaks it fails loudly
in CI before it ships.

## Query sanitization

User input is never passed to `to_tsquery` raw: `!!!` throws in
`to_tsquery`, and operators (`&`, `|`, `!`, `:*`) would let a
visitor write their own query. `search-query.ts` (`buildTsQuery`)
splits on whitespace, keeps only Unicode letters, digits and
combining marks, drops everything else, and joins the terms with
`&` (all terms must match). A query with no surviving terms
returns an empty page (total 0) without touching the database.

Bangla: the combining-mark class `\p{M}` matters — without it,
`ঢাকা` loses its vowel sign and becomes `ঢক`. Verified:
`to_tsvector('english', 'ঢাকা বই')` tokenizes to `'ঢাকা':1
'বই':2` and a matching `to_tsquery` returns true. The search
configuration is `english`, so there is no Bangla stemming or
stop-word tuning — Bangla terms match as exact tokens only.

## Filters, sorting, pagination

`GET /api/v1/listings` accepts:

| Parameter                      | Meaning                                                      |
| ------------------------------ | ------------------------------------------------------------ |
| `q`                            | full-text query (1–100 chars), relevance-ranked when present |
| `category`                     | category slug; an unknown slug returns an empty page         |
| `condition`                    | `NEW`, `LIKE_NEW`, `GOOD`, `FAIR`, `WORN`                    |
| `lendingMode`                  | `FREE`, `FEE`                                                |
| `area`                         | case-insensitive substring match on `pickupArea`             |
| `availableFrom`, `availableTo` | ISO dates, both required together, `from < to`               |
| `sort`                         | `newest` (default without `q`), `updated`, `relevance`       |
| `page`, `limit`                | page ≥ 1, limit 1–50, default 20                             |

The date filter excludes listings whose availability blocks or
confirmed bookings overlap the requested half-open `[from, to)`
range; adjacent ranges are allowed. Availability blocks are
advisory until Phase 5; confirmed bookings are the exclusion
constraint's states (approved or later, including a DISPUTED
booking that still holds the item — a post-return dispute
with `returnedAt` set never hides a listing). The response is
`{ items, page, limit, total,
totalPages }`.

Sorting: an explicit `sort` wins; otherwise `q` sorts by relevance
(`_relevance` on title + description, then `createdAt` desc) and no
`q` sorts newest first. There is no popularity sort — the blueprint
forbids inventing one.
