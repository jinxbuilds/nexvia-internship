-- Runs once, when the Postgres volume is first created.
-- fs03_dev is created by POSTGRES_DB; the test suite uses a separate database.
CREATE DATABASE fs03_test;
