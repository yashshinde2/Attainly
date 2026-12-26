-- Sprint 7.2 — Smart Achievement Evidence, Persistent Drafts & Evidence Audit History
-- Additive, forward-only migration. Compatible with migration-only production deploys.

CREATE TABLE "AchievementEvidence" (
  "id" TEXT NOT NULL,
  "institution_id" TEXT NOT NULL,
  "achievementId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "evidenceType" TEXT NOT NULL,
  "displayOrder" INTEGER NOT NULL DEFAULT 0,
  "isCover" BOOLEAN NOT NULL DEFAULT false,
  "caption" TEXT,
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AchievementEvidence_pkey" PRIMARY KEY ("institution_id", "id"),
  CONSTRAINT "AchievementEvidence_type_check" CHECK ("evidenceType" IN ('CERTIFICATE', 'EVENT_PHOTO', 'SUPPORTING_DOCUMENT')),
  CONSTRAINT "AchievementEvidence_order_check" CHECK ("displayOrder" >= 0),
  CONSTRAINT "AchievementEvidence_cover_check" CHECK (NOT ("isCover" = true AND "evidenceType" <> 'EVENT_PHOTO')),
  CONSTRAINT "AchievementEvidence_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AchievementEvidence_achievement_fkey" FOREIGN KEY ("institution_id", "achievementId") REFERENCES "Achievement"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AchievementEvidence_document_fkey" FOREIGN KEY ("institution_id", "documentId") REFERENCES "Document"("institution_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Enforce uniqueness for active (non-archived) evidence relationships
CREATE UNIQUE INDEX "AchievementEvidence_active_doc_uniq"
  ON "AchievementEvidence"("institution_id", "achievementId", "documentId")
  WHERE "archivedAt" IS NULL;

CREATE UNIQUE INDEX "AchievementEvidence_active_primary_cert_uniq"
  ON "AchievementEvidence"("institution_id", "achievementId")
  WHERE "evidenceType" = 'CERTIFICATE' AND "archivedAt" IS NULL;

CREATE UNIQUE INDEX "AchievementEvidence_active_cover_uniq"
  ON "AchievementEvidence"("institution_id", "achievementId")
  WHERE "isCover" = true AND "archivedAt" IS NULL;

CREATE UNIQUE INDEX "AchievementEvidence_active_order_uniq"
  ON "AchievementEvidence"("institution_id", "achievementId", "evidenceType", "displayOrder")
  WHERE "archivedAt" IS NULL;

CREATE INDEX "AchievementEvidence_lookup_idx"
  ON "AchievementEvidence"("institution_id", "achievementId", "evidenceType", "displayOrder");

CREATE INDEX "AchievementEvidence_document_idx"
  ON "AchievementEvidence"("institution_id", "documentId");

CREATE TABLE "AchievementDraft" (
  "id" TEXT NOT NULL,
  "institution_id" TEXT NOT NULL,
  "studentProfileId" TEXT NOT NULL,
  "targetAchievementId" TEXT,
  "title" TEXT NOT NULL DEFAULT '',
  "category" TEXT NOT NULL DEFAULT 'TECHNICAL',
  "categoryCode" TEXT,
  "subcategory" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PARTICIPATION',
  "participationLevel" TEXT,
  "teamType" TEXT,
  "teamName" TEXT,
  "result" TEXT,
  "organizer" TEXT,
  "role" TEXT,
  "description" TEXT,
  "awardedAt" TIMESTAMP(3),
  "primaryCertificateDocumentId" TEXT,
  "eventPhotosJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "supportingDocsJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "workflowState" TEXT NOT NULL DEFAULT 'DRAFT',
  "submittedAchievementId" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "lastSavedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AchievementDraft_pkey" PRIMARY KEY ("institution_id", "id"),
  CONSTRAINT "AchievementDraft_workflow_state_check" CHECK ("workflowState" IN ('DRAFT', 'SUBMITTED', 'DISCARDED')),
  CONSTRAINT "AchievementDraft_status_check" CHECK ("status" IN ('PARTICIPATION', 'WINNER')),
  CONSTRAINT "AchievementDraft_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AchievementDraft_student_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AchievementDraft_owner_state_idx"
  ON "AchievementDraft"("institution_id", "studentProfileId", "workflowState", "updatedAt" DESC);

CREATE TABLE "AchievementEvidenceAuditLog" (
  "id" TEXT NOT NULL,
  "institution_id" TEXT NOT NULL,
  "achievementId" TEXT NOT NULL,
  "evidenceId" TEXT,
  "documentId" TEXT,
  "action" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AchievementEvidenceAuditLog_pkey" PRIMARY KEY ("institution_id", "id"),
  CONSTRAINT "AchievementEvidenceAuditLog_action_check" CHECK ("action" IN (
    'SUBMITTED',
    'CERT_ATTACHED',
    'CERT_REPLACED',
    'PHOTO_ADDED',
    'PHOTO_REMOVED',
    'PHOTO_REORDERED',
    'VERIFIED',
    'REJECTED',
    'RESUBMITTED',
    'DELETED'
  )),
  CONSTRAINT "AchievementEvidenceAuditLog_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AchievementEvidenceAuditLog_achievement_idx"
  ON "AchievementEvidenceAuditLog"("institution_id", "achievementId", "createdAt" DESC);

-- Enable Row Level Security on all new Sprint 7.2 tables
ALTER TABLE "AchievementEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AchievementDraft" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AchievementEvidenceAuditLog" ENABLE ROW LEVEL SECURITY;

-- Explicitly revoke access from public/external roles
REVOKE ALL ON TABLE "AchievementEvidence" FROM PUBLIC;
REVOKE ALL ON TABLE "AchievementDraft" FROM PUBLIC;
REVOKE ALL ON TABLE "AchievementEvidenceAuditLog" FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE "AchievementEvidence", "AchievementDraft", "AchievementEvidenceAuditLog" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE "AchievementEvidence", "AchievementDraft", "AchievementEvidenceAuditLog" FROM authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "AchievementEvidence" TO attainly_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AchievementDraft" TO attainly_runtime;
    GRANT SELECT, INSERT ON TABLE "AchievementEvidenceAuditLog" TO attainly_runtime;

    CREATE POLICY "achievement_evidence_runtime_select" ON "AchievementEvidence" FOR SELECT TO attainly_runtime USING (true);
    CREATE POLICY "achievement_evidence_runtime_insert" ON "AchievementEvidence" FOR INSERT TO attainly_runtime WITH CHECK (true);
    CREATE POLICY "achievement_evidence_runtime_update" ON "AchievementEvidence" FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);

    CREATE POLICY "achievement_draft_runtime_all" ON "AchievementDraft" FOR ALL TO attainly_runtime USING (true) WITH CHECK (true);

    CREATE POLICY "achievement_evidence_audit_runtime_select" ON "AchievementEvidenceAuditLog" FOR SELECT TO attainly_runtime USING (true);
    CREATE POLICY "achievement_evidence_audit_runtime_insert" ON "AchievementEvidenceAuditLog" FOR INSERT TO attainly_runtime WITH CHECK (true);
  END IF;
END $$;
