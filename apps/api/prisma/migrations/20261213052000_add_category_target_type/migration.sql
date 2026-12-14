-- Phase 8: add CATEGORY to TargetType so audit rows about
-- category management have a fitting target type. Adding an
-- enum value is additive and cannot run inside a transaction
-- block; Prisma Migrate runs this statement outside a
-- transaction.
ALTER TYPE "TargetType" ADD VALUE 'CATEGORY';
