-- Invoices: customer PAN number (seller PAN lives in companies.settings.panNumber)
-- Run: psql $DATABASE_URL -f prisma/migrations/add_invoice_client_pan.sql
-- Additive and idempotent — safe to run against the live database.

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS client_pan text;
