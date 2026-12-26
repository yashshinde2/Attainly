-- Sprint 7.0 — GitHub Account Connection, Owned Project Import & Contribution Cache
-- Additive, forward-only migration. Compatible with migration-only production deploys (no CI bootstrap required).

CREATE TABLE "FacultyProject" (
  "id" TEXT NOT NULL,
  "institution_id" TEXT NOT NULL,
  "facultyProfileId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "teamMembers" TEXT,
  "techStack" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "outcomes" TEXT,
  "evidenceUrl" TEXT,
  "repositoryUrl" TEXT,
  "startDate" TIMESTAMP(3),
  "endDate" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FacultyProject_pkey" PRIMARY KEY ("institution_id", "id"),
  CONSTRAINT "FacultyProject_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "FacultyProject_faculty_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "FacultyProject_institution_id_facultyProfileId_idx" ON "FacultyProject"("institution_id", "facultyProfileId");

CREATE TABLE "GitHubOAuthTransaction" (
  "id" TEXT NOT NULL,
  "institution_id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "stateHash" TEXT NOT NULL,
  "codeVerifierEncrypted" TEXT NOT NULL,
  "returnTo" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GitHubOAuthTransaction_pkey" PRIMARY KEY ("institution_id", "id"),
  CONSTRAINT "GitHubOAuthTransaction_stateHash_key" UNIQUE ("stateHash"),
  CONSTRAINT "GitHubOAuthTransaction_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "GitHubOAuthTransaction_institution_id_userId_expiresAt_idx" ON "GitHubOAuthTransaction"("institution_id", "userId", "expiresAt");
CREATE INDEX "GitHubOAuthTransaction_expiresAt_idx" ON "GitHubOAuthTransaction"("expiresAt");

CREATE TABLE "GitHubConnection" (
  "id" TEXT NOT NULL,
  "institution_id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "githubUserId" BIGINT NOT NULL,
  "githubLogin" TEXT NOT NULL,
  "githubProfileUrl" TEXT NOT NULL,
  "githubAvatarUrl" TEXT,
  "accessTokenEncrypted" TEXT,
  "refreshTokenEncrypted" TEXT,
  "encryptionKeyVersion" INTEGER NOT NULL DEFAULT 1,
  "accessTokenExpiresAt" TIMESTAMP(3),
  "refreshTokenExpiresAt" TIMESTAMP(3),
  "state" TEXT NOT NULL DEFAULT 'CONNECTED',
  "showContributionGraph" BOOLEAN NOT NULL DEFAULT false,
  "showContributionTotal" BOOLEAN NOT NULL DEFAULT true,
  "showActiveDays" BOOLEAN NOT NULL DEFAULT true,
  "showProfileLink" BOOLEAN NOT NULL DEFAULT true,
  "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSyncedAt" TIMESTAMP(3),
  "disconnectedAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GitHubConnection_pkey" PRIMARY KEY ("institution_id", "id"),
  CONSTRAINT "GitHubConnection_institution_id_userId_key" UNIQUE ("institution_id", "userId"),
  CONSTRAINT "GitHubConnection_institution_id_githubUserId_key" UNIQUE ("institution_id", "githubUserId"),
  CONSTRAINT "GitHubConnection_state_check" CHECK ("state" IN ('CONNECTED', 'RECONNECT_REQUIRED', 'DISCONNECTED')),
  CONSTRAINT "GitHubConnection_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "GitHubConnection_institution_id_state_idx" ON "GitHubConnection"("institution_id", "state");

CREATE TABLE "GitHubProjectSource" (
  "id" TEXT NOT NULL,
  "institution_id" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "githubOwnerId" BIGINT NOT NULL,
  "githubRepoId" BIGINT NOT NULL,
  "repoName" TEXT NOT NULL,
  "canonicalUrl" TEXT NOT NULL,
  "studentProjectId" TEXT,
  "facultyProjectId" TEXT,
  "visibilityState" TEXT NOT NULL DEFAULT 'PRIVATE_REVIEW',
  "isFeatured" BOOLEAN NOT NULL DEFAULT false,
  "availabilityState" TEXT NOT NULL DEFAULT 'AVAILABLE',
  "ownershipVerifiedAt" TIMESTAMP(3) NOT NULL,
  "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GitHubProjectSource_pkey" PRIMARY KEY ("institution_id", "id"),
  CONSTRAINT "GitHubProjectSource_owner_repo_key" UNIQUE ("institution_id", "githubOwnerId", "githubRepoId"),
  CONSTRAINT "GitHubProjectSource_studentProject_key" UNIQUE ("institution_id", "studentProjectId"),
  CONSTRAINT "GitHubProjectSource_facultyProject_key" UNIQUE ("institution_id", "facultyProjectId"),
  CONSTRAINT "GitHubProjectSource_single_project_check" CHECK (
    ("studentProjectId" IS NOT NULL AND "facultyProjectId" IS NULL)
    OR ("studentProjectId" IS NULL AND "facultyProjectId" IS NOT NULL)
  ),
  CONSTRAINT "GitHubProjectSource_visibility_check" CHECK ("visibilityState" IN ('PRIVATE_REVIEW', 'PROFILE_VISIBLE')),
  CONSTRAINT "GitHubProjectSource_availability_check" CHECK ("availabilityState" IN ('AVAILABLE', 'ARCHIVED', 'UNAVAILABLE')),
  CONSTRAINT "GitHubProjectSource_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "GitHubProjectSource_studentProject_fkey" FOREIGN KEY ("institution_id", "studentProjectId") REFERENCES "StudentProject"("institution_id", "id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "GitHubProjectSource_facultyProject_fkey" FOREIGN KEY ("institution_id", "facultyProjectId") REFERENCES "FacultyProject"("institution_id", "id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "GitHubProjectSource_institution_id_ownerUserId_idx" ON "GitHubProjectSource"("institution_id", "ownerUserId");

CREATE TABLE "GitHubContributionCache" (
  "id" TEXT NOT NULL,
  "institution_id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "githubUserId" BIGINT NOT NULL,
  "totalContributions" INTEGER NOT NULL DEFAULT 0,
  "activeDays" INTEGER NOT NULL DEFAULT 0,
  "calendarJson" JSONB NOT NULL,
  "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GitHubContributionCache_pkey" PRIMARY KEY ("institution_id", "id"),
  CONSTRAINT "GitHubContributionCache_institution_id_userId_key" UNIQUE ("institution_id", "userId"),
  CONSTRAINT "GitHubContributionCache_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "GitHubContributionCache_expiresAt_idx" ON "GitHubContributionCache"("expiresAt");

-- Enable Row Level Security on all new tables
ALTER TABLE "FacultyProject" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GitHubOAuthTransaction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GitHubConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GitHubProjectSource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GitHubContributionCache" ENABLE ROW LEVEL SECURITY;

-- Explicitly revoke access from external/public roles where present
REVOKE ALL ON TABLE "FacultyProject" FROM PUBLIC;
REVOKE ALL ON TABLE "GitHubOAuthTransaction" FROM PUBLIC;
REVOKE ALL ON TABLE "GitHubConnection" FROM PUBLIC;
REVOKE ALL ON TABLE "GitHubProjectSource" FROM PUBLIC;
REVOKE ALL ON TABLE "GitHubContributionCache" FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE "FacultyProject", "GitHubOAuthTransaction", "GitHubConnection", "GitHubProjectSource", "GitHubContributionCache" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE "FacultyProject", "GitHubOAuthTransaction", "GitHubConnection", "GitHubProjectSource", "GitHubContributionCache" FROM authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FacultyProject", "GitHubOAuthTransaction", "GitHubContributionCache" TO attainly_runtime;
    GRANT SELECT, INSERT, UPDATE ON TABLE "GitHubConnection", "GitHubProjectSource" TO attainly_runtime;

    CREATE POLICY "faculty_project_runtime_all" ON "FacultyProject" FOR ALL TO attainly_runtime USING (true) WITH CHECK (true);
    CREATE POLICY "github_oauth_tx_runtime_all" ON "GitHubOAuthTransaction" FOR ALL TO attainly_runtime USING (true) WITH CHECK (true);
    CREATE POLICY "github_contrib_cache_runtime_all" ON "GitHubContributionCache" FOR ALL TO attainly_runtime USING (true) WITH CHECK (true);

    CREATE POLICY "github_connection_runtime_select" ON "GitHubConnection" FOR SELECT TO attainly_runtime USING (true);
    CREATE POLICY "github_connection_runtime_insert" ON "GitHubConnection" FOR INSERT TO attainly_runtime WITH CHECK (true);
    CREATE POLICY "github_connection_runtime_update" ON "GitHubConnection" FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);

    CREATE POLICY "github_project_source_runtime_select" ON "GitHubProjectSource" FOR SELECT TO attainly_runtime USING (true);
    CREATE POLICY "github_project_source_runtime_insert" ON "GitHubProjectSource" FOR INSERT TO attainly_runtime WITH CHECK (true);
    CREATE POLICY "github_project_source_runtime_update" ON "GitHubProjectSource" FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);
  END IF;
END $$;
