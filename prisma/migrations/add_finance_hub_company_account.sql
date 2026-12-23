-- The hub no longer asks for a bank account. Each company with a start date keeps its
-- money in one account made for it; this adds it where there is none.
INSERT INTO "fin_bank_accounts" ("bank_account_id", "company_id", "name")
SELECT gen_random_uuid()::text, s."company_id", 'Company' FROM "fin_settings" s
WHERE s."start_date" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "fin_bank_accounts" b WHERE b."company_id" = s."company_id");
