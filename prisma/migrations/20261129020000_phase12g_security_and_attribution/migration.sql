-- Phase 12G: Shared PostgreSQL rate limiting and document malware scan/quarantine status
ALTER TABLE "Document"
  ADD COLUMN IF NOT EXISTS "scanStatus" TEXT NOT NULL DEFAULT 'NOT_SCANNED',
  ADD COLUMN IF NOT EXISTS "scannedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "RateLimitBucket" (
  "key" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 1,
  "resetAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);
