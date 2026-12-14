-- Full-text search index for public listing search (blueprint §5.3).
-- Prisma's @@fulltext attribute is not supported on PostgreSQL, so
-- this index is hand-written SQL. The listings service uses Prisma's
-- `search` filter and `_relevance` ordering, which query
-- to_tsvector('english', title || ' ' || description); this GIN index
-- matches that expression so the search can use the index.
CREATE INDEX "listings_title_description_fts_idx"
  ON "listings"
  USING GIN (to_tsvector('english', "title" || ' ' || "description"));
