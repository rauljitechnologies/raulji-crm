-- Set in the CRM: only these invoices can be used in the Finance Hub.
-- Invoices already in the accounts keep their place.
ALTER TABLE "invoices" ADD COLUMN "in_finance" BOOLEAN NOT NULL DEFAULT false;
UPDATE "invoices" i SET "in_finance" = true
WHERE EXISTS (SELECT 1 FROM "fin_journals" j WHERE j."source_type" = 'INVOICE' AND j."source_id" = i."invoice_id" AND j."reversal_of_id" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "fin_journals" r WHERE r."reversal_of_id" = j."journal_id"));
