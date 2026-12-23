-- The Finance Hub shows only the companies added to it. Companies that already have
-- finance settings stay in; any other company is added from Finance settings.
ALTER TABLE "fin_settings" ADD COLUMN "in_hub" BOOLEAN NOT NULL DEFAULT false;
UPDATE "fin_settings" SET "in_hub" = true;
