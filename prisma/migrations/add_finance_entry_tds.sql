-- TDS the client deducted from income entered without an invoice; it is part of amount + GST, not on top
ALTER TABLE "fin_entries" ADD COLUMN "tds_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
