-- Finance Hub: ledger, receipts, profit sharing, withdrawals, audit.
-- Adds new tables only; no existing table is altered. Apply once, in one transaction:
--   psql -1 -v ON_ERROR_STOP=1 -f prisma/migrations/add_finance_hub.sql

-- CreateTable
CREATE TABLE "fin_settings" (
    "company_id" TEXT NOT NULL,
    "start_date" DATE,
    "basis" TEXT NOT NULL DEFAULT 'CASH',
    "min_reserve" DECIMAL(14,2) NOT NULL DEFAULT 40000,
    "reserve_policy" TEXT NOT NULL DEFAULT 'APPROVAL',
    "gst_rates" JSONB NOT NULL DEFAULT '[0,5,12,18,28,40]',
    "tds_sections" JSONB NOT NULL DEFAULT '[]',
    "payment_methods" JSONB NOT NULL DEFAULT '["BANK","UPI","CASH"]',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fin_settings_pkey" PRIMARY KEY ("company_id")
);

-- CreateTable
CREATE TABLE "fin_bank_accounts" (
    "bank_account_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "bank_name" TEXT,
    "last4" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_bank_accounts_pkey" PRIMARY KEY ("bank_account_id")
);

-- CreateTable
CREATE TABLE "fin_members" (
    "member_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "user_id" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_members_pkey" PRIMARY KEY ("member_id")
);

-- CreateTable
CREATE TABLE "fin_share_rules" (
    "rule_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "effective_from" DATE NOT NULL,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_share_rules_pkey" PRIMARY KEY ("rule_id")
);

-- CreateTable
CREATE TABLE "fin_share_lines" (
    "line_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "member_id" TEXT,
    "percent" DECIMAL(6,3) NOT NULL,

    CONSTRAINT "fin_share_lines_pkey" PRIMARY KEY ("line_id")
);

-- CreateTable
CREATE TABLE "fin_categories" (
    "category_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "fin_categories_pkey" PRIMARY KEY ("category_id")
);

-- CreateTable
CREATE TABLE "fin_custom_fields" (
    "field_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "applies_to" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'TEXT',
    "options" JSONB NOT NULL DEFAULT '[]',
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "fin_custom_fields_pkey" PRIMARY KEY ("field_id")
);

-- CreateTable
CREATE TABLE "fin_journals" (
    "journal_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "memo" TEXT,
    "reversal_of_id" TEXT,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_journals_pkey" PRIMARY KEY ("journal_id")
);

-- CreateTable
CREATE TABLE "fin_journal_lines" (
    "line_id" TEXT NOT NULL,
    "journal_id" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "debit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "bank_account_id" TEXT,
    "member_id" TEXT,

    CONSTRAINT "fin_journal_lines_pkey" PRIMARY KEY ("line_id")
);

-- CreateTable
CREATE TABLE "fin_receipts" (
    "receipt_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "bank_account_id" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'BANK',
    "reference" TEXT,
    "bank_amount" DECIMAL(14,2) NOT NULL,
    "tds_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "bank_charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "other_deductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "settled" DECIMAL(14,2) NOT NULL,
    "taxable_part" DECIMAL(14,2) NOT NULL,
    "tds_section" TEXT,
    "tds_certificate" TEXT,
    "tds_status" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'POSTED',
    "journal_id" TEXT NOT NULL,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_receipts_pkey" PRIMARY KEY ("receipt_id")
);

-- CreateTable
CREATE TABLE "fin_expense_details" (
    "expense_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "vendor" TEXT,
    "vendor_invoice_no" TEXT,
    "itc_eligible" BOOLEAN NOT NULL DEFAULT false,
    "paid_by_member_id" TEXT,
    "bank_account_id" TEXT,
    "status" TEXT NOT NULL,
    "paid_on" DATE,
    "custom_values" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "fin_expense_details_pkey" PRIMARY KEY ("expense_id")
);

-- CreateTable
CREATE TABLE "fin_entries" (
    "entry_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "category" TEXT,
    "treatment" TEXT NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'INCREASE',
    "base_amount" DECIMAL(14,2),
    "percent" DECIMAL(6,3),
    "amount" DECIMAL(14,2) NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PAID',
    "bank_account_id" TEXT,
    "member_id" TEXT,
    "description" TEXT,
    "custom_values" JSONB NOT NULL DEFAULT '{}',
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_entries_pkey" PRIMARY KEY ("entry_id")
);

-- CreateTable
CREATE TABLE "fin_gst_periods" (
    "period_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "filing_status" TEXT NOT NULL DEFAULT 'OPEN',
    "filed_on" DATE,
    "reference" TEXT,

    CONSTRAINT "fin_gst_periods_pkey" PRIMARY KEY ("period_id")
);

-- CreateTable
CREATE TABLE "fin_distributions" (
    "distribution_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "up_to" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'FINAL',
    "journal_id" TEXT NOT NULL,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_distributions_pkey" PRIMARY KEY ("distribution_id")
);

-- CreateTable
CREATE TABLE "fin_distribution_lines" (
    "line_id" TEXT NOT NULL,
    "distribution_id" TEXT NOT NULL,
    "member_id" TEXT,
    "percent" DECIMAL(6,3) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "fin_distribution_lines_pkey" PRIMARY KEY ("line_id")
);

-- CreateTable
CREATE TABLE "fin_withdrawals" (
    "withdrawal_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "member_id" TEXT NOT NULL,
    "bank_account_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'PROFIT',
    "amount" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "override_reason" TEXT,
    "reference" TEXT,
    "paid_on" DATE,
    "requested_by_user_id" TEXT,
    "approved_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_withdrawals_pkey" PRIMARY KEY ("withdrawal_id")
);

-- CreateTable
CREATE TABLE "fin_attachments" (
    "attachment_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploaded_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_attachments_pkey" PRIMARY KEY ("attachment_id")
);

-- CreateTable
CREATE TABLE "fin_audit" (
    "audit_id" TEXT NOT NULL,
    "company_id" TEXT,
    "user_id" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fin_audit_pkey" PRIMARY KEY ("audit_id")
);

-- CreateTable
CREATE TABLE "fin_invoice_details" (
    "invoice_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "project" TEXT,
    "gst_type" TEXT NOT NULL DEFAULT 'CGST_SGST',
    "tds_percent" DECIMAL(6,3),
    "custom_values" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "fin_invoice_details_pkey" PRIMARY KEY ("invoice_id")
);

-- CreateTable
CREATE TABLE "fin_statement_links" (
    "statement_id" TEXT NOT NULL,
    "bank_account_id" TEXT NOT NULL,

    CONSTRAINT "fin_statement_links_pkey" PRIMARY KEY ("statement_id")
);

-- CreateTable
CREATE TABLE "fin_bank_matches" (
    "txn_id" TEXT NOT NULL,
    "line_id" TEXT NOT NULL,

    CONSTRAINT "fin_bank_matches_pkey" PRIMARY KEY ("txn_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fin_bank_accounts_company_id_name_key" ON "fin_bank_accounts"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "fin_members_name_key" ON "fin_members"("name");

-- CreateIndex
CREATE UNIQUE INDEX "fin_members_user_id_key" ON "fin_members"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "fin_share_rules_company_id_effective_from_key" ON "fin_share_rules"("company_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "fin_share_lines_rule_id_member_id_key" ON "fin_share_lines"("rule_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "fin_categories_company_id_kind_name_key" ON "fin_categories"("company_id", "kind", "name");

-- CreateIndex
CREATE UNIQUE INDEX "fin_custom_fields_company_id_applies_to_label_key" ON "fin_custom_fields"("company_id", "applies_to", "label");

-- CreateIndex
CREATE UNIQUE INDEX "fin_journals_reversal_of_id_key" ON "fin_journals"("reversal_of_id");

-- CreateIndex
CREATE INDEX "fin_journals_company_id_date_idx" ON "fin_journals"("company_id", "date");

-- CreateIndex
CREATE INDEX "fin_journals_source_type_source_id_idx" ON "fin_journals"("source_type", "source_id");

-- CreateIndex
CREATE INDEX "fin_journal_lines_journal_id_idx" ON "fin_journal_lines"("journal_id");

-- CreateIndex
CREATE INDEX "fin_journal_lines_account_idx" ON "fin_journal_lines"("account");

-- CreateIndex
CREATE UNIQUE INDEX "fin_receipts_journal_id_key" ON "fin_receipts"("journal_id");

-- CreateIndex
CREATE INDEX "fin_receipts_invoice_id_idx" ON "fin_receipts"("invoice_id");

-- CreateIndex
CREATE INDEX "fin_receipts_company_id_date_idx" ON "fin_receipts"("company_id", "date");

-- CreateIndex
CREATE INDEX "fin_expense_details_company_id_idx" ON "fin_expense_details"("company_id");

-- CreateIndex
CREATE INDEX "fin_entries_company_id_date_idx" ON "fin_entries"("company_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "fin_gst_periods_company_id_year_month_key" ON "fin_gst_periods"("company_id", "year", "month");

-- CreateIndex
CREATE UNIQUE INDEX "fin_distributions_journal_id_key" ON "fin_distributions"("journal_id");

-- CreateIndex
CREATE INDEX "fin_distributions_company_id_up_to_idx" ON "fin_distributions"("company_id", "up_to");

-- CreateIndex
CREATE INDEX "fin_distribution_lines_distribution_id_idx" ON "fin_distribution_lines"("distribution_id");

-- CreateIndex
CREATE INDEX "fin_withdrawals_company_id_status_idx" ON "fin_withdrawals"("company_id", "status");

-- CreateIndex
CREATE INDEX "fin_attachments_entity_type_entity_id_idx" ON "fin_attachments"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "fin_audit_company_id_created_at_idx" ON "fin_audit"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "fin_audit_entity_entity_id_idx" ON "fin_audit"("entity", "entity_id");

-- CreateIndex
CREATE INDEX "fin_invoice_details_company_id_idx" ON "fin_invoice_details"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "fin_bank_matches_line_id_key" ON "fin_bank_matches"("line_id");

-- AddForeignKey
ALTER TABLE "fin_settings" ADD CONSTRAINT "fin_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_bank_accounts" ADD CONSTRAINT "fin_bank_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_members" ADD CONSTRAINT "fin_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_share_rules" ADD CONSTRAINT "fin_share_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_share_lines" ADD CONSTRAINT "fin_share_lines_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "fin_share_rules"("rule_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_share_lines" ADD CONSTRAINT "fin_share_lines_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "fin_members"("member_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_categories" ADD CONSTRAINT "fin_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_custom_fields" ADD CONSTRAINT "fin_custom_fields_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_journals" ADD CONSTRAINT "fin_journals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_journals" ADD CONSTRAINT "fin_journals_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "fin_journals"("journal_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_journal_lines" ADD CONSTRAINT "fin_journal_lines_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "fin_journals"("journal_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_journal_lines" ADD CONSTRAINT "fin_journal_lines_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "fin_bank_accounts"("bank_account_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_journal_lines" ADD CONSTRAINT "fin_journal_lines_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "fin_members"("member_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_receipts" ADD CONSTRAINT "fin_receipts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_receipts" ADD CONSTRAINT "fin_receipts_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("invoice_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_receipts" ADD CONSTRAINT "fin_receipts_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "fin_bank_accounts"("bank_account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_expense_details" ADD CONSTRAINT "fin_expense_details_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_expense_details" ADD CONSTRAINT "fin_expense_details_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses"("expense_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_expense_details" ADD CONSTRAINT "fin_expense_details_paid_by_member_id_fkey" FOREIGN KEY ("paid_by_member_id") REFERENCES "fin_members"("member_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_expense_details" ADD CONSTRAINT "fin_expense_details_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "fin_bank_accounts"("bank_account_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_entries" ADD CONSTRAINT "fin_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_entries" ADD CONSTRAINT "fin_entries_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "fin_bank_accounts"("bank_account_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_entries" ADD CONSTRAINT "fin_entries_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "fin_members"("member_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_gst_periods" ADD CONSTRAINT "fin_gst_periods_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_distributions" ADD CONSTRAINT "fin_distributions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_distribution_lines" ADD CONSTRAINT "fin_distribution_lines_distribution_id_fkey" FOREIGN KEY ("distribution_id") REFERENCES "fin_distributions"("distribution_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_distribution_lines" ADD CONSTRAINT "fin_distribution_lines_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "fin_members"("member_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_withdrawals" ADD CONSTRAINT "fin_withdrawals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_withdrawals" ADD CONSTRAINT "fin_withdrawals_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "fin_members"("member_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_withdrawals" ADD CONSTRAINT "fin_withdrawals_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "fin_bank_accounts"("bank_account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_attachments" ADD CONSTRAINT "fin_attachments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_invoice_details" ADD CONSTRAINT "fin_invoice_details_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_invoice_details" ADD CONSTRAINT "fin_invoice_details_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("invoice_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_statement_links" ADD CONSTRAINT "fin_statement_links_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "bank_statements"("statement_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_statement_links" ADD CONSTRAINT "fin_statement_links_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "fin_bank_accounts"("bank_account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_bank_matches" ADD CONSTRAINT "fin_bank_matches_txn_id_fkey" FOREIGN KEY ("txn_id") REFERENCES "bank_transactions"("txn_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fin_bank_matches" ADD CONSTRAINT "fin_bank_matches_line_id_fkey" FOREIGN KEY ("line_id") REFERENCES "fin_journal_lines"("line_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Rules the database itself enforces ───────────────────────

ALTER TABLE fin_journal_lines ADD CONSTRAINT fin_line_one_side
  CHECK (debit >= 0 AND credit >= 0 AND (debit = 0) <> (credit = 0));
ALTER TABLE fin_journal_lines ADD CONSTRAINT fin_line_bank
  CHECK ((account = 'BANK') = (bank_account_id IS NOT NULL));
ALTER TABLE fin_journal_lines ADD CONSTRAINT fin_line_member
  CHECK ((account IN ('MEMBER_PROFIT', 'MEMBER_REIMBURSEMENT')) = (member_id IS NOT NULL));
ALTER TABLE fin_share_lines ADD CONSTRAINT fin_share_range CHECK (percent >= 0 AND percent <= 100);
ALTER TABLE fin_withdrawals ADD CONSTRAINT fin_withdrawal_positive CHECK (amount > 0);
ALTER TABLE fin_settings ADD CONSTRAINT fin_reserve_positive CHECK (min_reserve >= 0);

-- One company line per share rule (NULLs are distinct in the ordinary unique index)
CREATE UNIQUE INDEX fin_share_lines_company_key ON fin_share_lines (rule_id) WHERE member_id IS NULL;
-- The same bank reference cannot be entered twice while the first payment stands
CREATE UNIQUE INDEX fin_receipts_reference_key ON fin_receipts (company_id, bank_account_id, lower(reference))
  WHERE status = 'POSTED' AND reference IS NOT NULL;
-- Nor the same vendor bill
CREATE UNIQUE INDEX fin_expense_vendor_bill_key ON fin_expense_details (company_id, lower(vendor), lower(vendor_invoice_no))
  WHERE status <> 'REVERSED' AND vendor IS NOT NULL AND vendor_invoice_no IS NOT NULL;

-- Debits equal credits, checked at commit
CREATE FUNCTION fin_check_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d numeric; c numeric; jid text;
BEGIN
  jid := NEW.journal_id;
  SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0) INTO d, c FROM fin_journal_lines WHERE journal_id = jid;
  IF d <> c OR d = 0 THEN
    RAISE EXCEPTION 'Journal % is not balanced: debit %, credit %', jid, d, c;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_lines_balanced AFTER INSERT ON fin_journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_check_balanced();
CREATE CONSTRAINT TRIGGER fin_journal_balanced AFTER INSERT ON fin_journals
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_check_balanced();

-- Every share rule totals exactly 100%
CREATE FUNCTION fin_check_share() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t numeric;
BEGIN
  SELECT coalesce(sum(percent), 0) INTO t FROM fin_share_lines WHERE rule_id = NEW.rule_id;
  IF t <> 100 THEN RAISE EXCEPTION 'Profit shares total %, not 100', t; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_share_total AFTER INSERT ON fin_share_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_check_share();
CREATE CONSTRAINT TRIGGER fin_share_rule_total AFTER INSERT ON fin_share_rules
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_check_share();

-- Posted history is permanent
CREATE FUNCTION fin_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: post a reversal instead', TG_TABLE_NAME;
END $$;
CREATE TRIGGER fin_journals_keep BEFORE UPDATE OR DELETE ON fin_journals FOR EACH ROW EXECUTE FUNCTION fin_append_only();
CREATE TRIGGER fin_lines_keep BEFORE UPDATE OR DELETE ON fin_journal_lines FOR EACH ROW EXECUTE FUNCTION fin_append_only();
CREATE TRIGGER fin_audit_keep BEFORE UPDATE OR DELETE ON fin_audit FOR EACH ROW EXECUTE FUNCTION fin_append_only();
CREATE TRIGGER fin_dist_lines_keep BEFORE UPDATE OR DELETE ON fin_distribution_lines FOR EACH ROW EXECUTE FUNCTION fin_append_only();
CREATE TRIGGER fin_share_lines_keep BEFORE UPDATE OR DELETE ON fin_share_lines FOR EACH ROW EXECUTE FUNCTION fin_append_only();
CREATE TRIGGER fin_share_rules_keep BEFORE UPDATE OR DELETE ON fin_share_rules FOR EACH ROW EXECUTE FUNCTION fin_append_only();
