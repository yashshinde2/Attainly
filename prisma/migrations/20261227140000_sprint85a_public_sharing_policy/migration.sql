-- Sprint 8.5A: Institutional Public Sharing Governance & Privacy Controls
-- Forward-only additive migration. Does not modify existing tables or data.

ALTER TABLE "InstitutionConfig"
  ADD COLUMN IF NOT EXISTS "publicSharingPolicyJson" JSONB;
