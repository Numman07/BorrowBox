-- Runs once, on the first start of the Docker PostgreSQL container,
-- as the bootstrap superuser. Creates the test and shadow databases
-- alongside the application database (POSTGRES_DB).
--
-- Ownership and CONNECT grants are applied by the manual setup step
-- in the README ("Database setup"), which also creates the
-- least-privilege application user and transfers all three databases
-- to it. Until that step runs, the databases belong to the bootstrap
-- superuser and the application cannot write to them.
CREATE DATABASE borrowbox_test;
CREATE DATABASE borrowbox_shadow;
