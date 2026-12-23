-- Every payment received on an invoice, one by one. Empty for older invoices: their single
-- payment is still read from paid_amount, tds_amount and paid_at, so nothing is rewritten.
ALTER TABLE "invoices" ADD COLUMN "payments" JSONB;
