-- Migration: Add marketing attribution / analytics fields to leads
-- Run: psql $DATABASE_URL -f prisma/migrations/add_lead_attribution.sql
-- Additive and idempotent — safe to run against the live database.

ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "lead_source"       TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "utm_source"        TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "utm_medium"        TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "utm_campaign"      TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "utm_term"          TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "utm_content"       TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "gclid"             TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "ga_client_id"      TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "ga_session_id"     TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "ga_session_number" TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "page_url"          TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "page_name"         TEXT;

CREATE INDEX IF NOT EXISTS "leads_company_id_utm_campaign_idx" ON "leads" ("company_id", "utm_campaign");

-- Backfill from custom_fields, where the website form has been posting this data
-- as free-form JSON. Only fills columns that are still empty, so re-running is safe.
UPDATE "leads" SET
  "lead_source"       = COALESCE("lead_source",       NULLIF(custom_fields->>'lead_source', '')),
  "utm_source"        = COALESCE("utm_source",        NULLIF(custom_fields->>'utm_source', '')),
  "utm_medium"        = COALESCE("utm_medium",        NULLIF(custom_fields->>'utm_medium', '')),
  "utm_campaign"      = COALESCE("utm_campaign",      NULLIF(custom_fields->>'utm_campaign', '')),
  "utm_term"          = COALESCE("utm_term",          NULLIF(custom_fields->>'utm_term', '')),
  "utm_content"       = COALESCE("utm_content",       NULLIF(custom_fields->>'utm_content', '')),
  "gclid"             = COALESCE("gclid",             NULLIF(custom_fields->>'gclid', '')),
  "ga_client_id"      = COALESCE("ga_client_id",      NULLIF(custom_fields->>'ga_client_id', '')),
  "ga_session_id"     = COALESCE("ga_session_id",     NULLIF(custom_fields->>'ga_session_id', '')),
  "ga_session_number" = COALESCE("ga_session_number", NULLIF(custom_fields->>'ga_session_number', '')),
  "page_url"          = COALESCE("page_url",          NULLIF(custom_fields->>'page_url', '')),
  "page_name"         = COALESCE("page_name",         NULLIF(COALESCE(custom_fields->>'page_name', custom_fields->>'page_title', custom_fields->>'form_title'), ''))
WHERE custom_fields IS NOT NULL AND jsonb_typeof(custom_fields) = 'object';
