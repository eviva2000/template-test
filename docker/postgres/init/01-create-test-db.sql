-- Runs once, when the data volume is first created.
-- The test database is separate so tests never write to harness_template_dev (AC-3.2).
CREATE DATABASE harness_template_test OWNER app;
