-- Payroll: employee DOB / Aadhaar / passport numbers + KYC document uploads
-- Run: psql $DATABASE_URL -f prisma/migrations/add_employee_kyc.sql
-- Additive and idempotent — safe to run against the live database.

ALTER TABLE employees ADD COLUMN IF NOT EXISTS date_of_birth timestamp(3);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS aadhaar_no    text;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS passport_no   text;

CREATE TABLE IF NOT EXISTS employee_documents (
  document_id  text PRIMARY KEY,
  employee_id  text NOT NULL REFERENCES employees(employee_id) ON DELETE CASCADE,
  company_id   text NOT NULL,
  doc_type     text NOT NULL,
  file_name    text NOT NULL,
  mime_type    text NOT NULL,
  size         integer NOT NULL,
  data         bytea NOT NULL,
  uploaded_at  timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS employee_documents_employee_id_doc_type_idx ON employee_documents(employee_id, doc_type);
