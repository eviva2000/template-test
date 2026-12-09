-- Runs once, when the data volume is first created.
-- The test database is separate so tests never write to template_test_dev (AC-3.2).
CREATE DATABASE template_test_test OWNER app;
