-- BorrowBox local database roles (review batch 1).
-- Run as the PostgreSQL superuser (postgres) against the
-- borrowbox database AFTER migrations, replacing passwords.
-- Runtime can read/write app tables but audit_logs is
-- append-only: SELECT + INSERT, never UPDATE/DELETE.
--
--   psql -U postgres -d borrowbox -f scripts/db-roles.sql
--
-- Roles: borrowbox (runtime), borrowbox_migrate (DDL),
-- borrowbox_backup (read-only dump), borrowbox_test (tests).

-- CREATE ROLE borrowbox LOGIN PASSWORD 'change-me';
-- CREATE ROLE borrowbox_migrate LOGIN PASSWORD 'change-me';
-- CREATE ROLE borrowbox_backup LOGIN PASSWORD 'change-me';

GRANT CONNECT ON DATABASE borrowbox TO borrowbox, borrowbox_migrate, borrowbox_backup;
GRANT USAGE ON SCHEMA public TO borrowbox, borrowbox_backup;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO borrowbox;
REVOKE UPDATE, DELETE ON audit_logs FROM borrowbox;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO borrowbox_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO borrowbox;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO borrowbox_backup;
-- Verify: \z audit_logs  (borrowbox must show only r + a)

-- Ownership must move away from runtime, or table-owner rights
-- (incl. TRUNCATE) remain. Run once as superuser; adjust the
-- owner name to your migration role.
--   REASSIGN OWNED BY borrowbox TO borrowbox_migrate;
GRANT CREATE ON SCHEMA public TO borrowbox_migrate;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM borrowbox;
ALTER DEFAULT PRIVILEGES FOR ROLE borrowbox_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO borrowbox;
ALTER DEFAULT PRIVILEGES FOR ROLE borrowbox_migrate IN SCHEMA public
  GRANT SELECT ON TABLES TO borrowbox_backup;
-- Audit checkpoint: record the head hash outside the database
-- (backup manifest / password manager) after each backup:
--   SELECT entry_hash FROM audit_logs
--   WHERE entry_hash IS NOT NULL ORDER BY created_at DESC LIMIT 1;
