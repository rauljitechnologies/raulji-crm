-- Contact details of a member, and several versions of a split on one date:
-- split rows are never edited, so the newest version of a date is the one in use.
ALTER TABLE "fin_members" ADD COLUMN "phone" TEXT, ADD COLUMN "email" TEXT;
DROP INDEX "fin_share_rules_company_id_effective_from_key";
CREATE INDEX "fin_share_rules_company_id_effective_from_idx" ON "fin_share_rules"("company_id", "effective_from");
