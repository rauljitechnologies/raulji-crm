-- The Finance Hub keeps its own figures. It only reads an invoice's bill from the CRM
-- when the invoice is picked, and its expenses live in its own table.
CREATE TABLE "fin_expenses" (
    "expense_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "gst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "gst_percent" DECIMAL(6,3),
    "pay_mode" TEXT NOT NULL DEFAULT 'BANK',
    "reference" TEXT,
    "notes" TEXT,
    "due_date" DATE,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fin_expenses_pkey" PRIMARY KEY ("expense_id")
);
CREATE INDEX "fin_expenses_company_id_date_idx" ON "fin_expenses"("company_id", "date");
ALTER TABLE "fin_expenses" ADD CONSTRAINT "fin_expenses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Fails, and changes nothing, if the hub already holds expenses kept in the CRM's table
ALTER TABLE "fin_expense_details" DROP CONSTRAINT "fin_expense_details_expense_id_fkey";
ALTER TABLE "fin_expense_details" ADD CONSTRAINT "fin_expense_details_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "fin_expenses"("expense_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The bill as it was when the invoice was picked
ALTER TABLE "fin_invoice_details" ADD COLUMN "bill" JSONB;
INSERT INTO "fin_invoice_details" ("invoice_id", "company_id", "gst_type", "bill")
SELECT i."invoice_id", i."company_id",
  CASE WHEN i."total_gst" = 0 THEN 'EXEMPT' WHEN left(c."gst", 2) = left(i."client_gst", 2) THEN 'CGST_SGST' ELSE 'IGST' END,
  jsonb_build_object('invoiceNumber', i."invoice_number", 'clientName', i."client_name", 'clientGst', i."client_gst", 'invoiceDate', to_char(i."invoice_date", 'YYYY-MM-DD'), 'dueDate', to_char(i."due_date", 'YYYY-MM-DD'), 'subtotal', i."subtotal", 'totalGst', i."total_gst", 'grandTotal', i."grand_total", 'description', coalesce(i."items"->0->>'description', ''))
FROM "invoices" i JOIN "companies" c USING ("company_id")
WHERE EXISTS (SELECT 1 FROM "fin_journals" j WHERE j."source_type" = 'INVOICE' AND j."source_id" = i."invoice_id" AND j."reversal_of_id" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "fin_journals" r WHERE r."reversal_of_id" = j."journal_id"))
ON CONFLICT ("invoice_id") DO UPDATE SET "bill" = EXCLUDED."bill";
