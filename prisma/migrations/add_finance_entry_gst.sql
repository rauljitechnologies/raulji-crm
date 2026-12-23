-- GST on income entered without an invoice; "amount" stays the part before GST
ALTER TABLE "fin_entries" ADD COLUMN "gst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
