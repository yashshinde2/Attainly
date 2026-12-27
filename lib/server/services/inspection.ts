import 'server-only'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { z } from 'zod'
import { get } from '@vercel/blob'
import { resolveBlobReadWriteToken } from '@/lib/server/env'
import { resolveLocalBlobPath } from '@/lib/server/repositories/blob-document-storage'
import { prisma } from '@/lib/server/db'
import { requirePermission, type AuthenticatedPrincipal } from '../authorization'
import { assertDepartmentAccess, resolveDepartmentScope } from './admin-command'
import { sanitizeActionError } from '@/lib/server/api-error'
import { isDocumentDownloadAllowed, resolveScanMode } from './malware-scanner'
import { hasAchievementEvidenceSchema } from '@/lib/server/achievement-evidence/schema'
import type { ReportEntityType } from '@/lib/reporting-registry'
import { addStudioReportToArchive } from './report-archive'
import { StreamingZipWriter } from '../streaming-zip'

const inspectionSchema = z.object({
  framework: z.enum(['NAAC', 'NBA', 'AICTE', 'CUSTOM']).default('CUSTOM'),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  academicYearIds: z.array(z.string().min(1)).default([]),
  departmentIds: z.array(z.string().min(1)).default([]),
  reportIds: z.array(z.string().min(1)).default([]),
  documentIds: z.array(z.string().min(1)).default([]),
  includeUnverified: z.boolean().default(false),
})

export async function listInspectionCollections(principal: AuthenticatedPrincipal) {
  requirePermission(principal, 'report:view')
  return prisma.inspectionCollection.findMany({
    where: { institutionId: principal.institutionId },
    orderBy: { createdAt: 'desc' },
  })
}

export async function createInspectionCollection(principal: AuthenticatedPrincipal, raw: unknown) {
  requirePermission(principal, 'report:view')
  const data = inspectionSchema.parse(raw)
  const allowedDepts = await resolveDepartmentScope(principal)
  for (const deptId of data.departmentIds) {
    assertDepartmentAccess(allowedDepts, deptId)
  }
  return prisma.inspectionCollection.create({
    data: {
      institutionId: principal.institutionId,
      ...data,
      status: 'READY',
      createdByUserId: principal.userId,
    },
  })
}

export async function deleteInspectionCollection(principal: AuthenticatedPrincipal, collectionId: string) {
  requirePermission(principal, 'report:view')
  await prisma.inspectionCollection.delete({
    where: { institutionId_id: { institutionId: principal.institutionId, id: collectionId } },
  })
}

function sanitizeSegment(s: string): string {
  return s.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'item'
}

export async function generateInspectionZipPackage(principal: AuthenticatedPrincipal, collectionId: string) {
  const { filename, archive } = await generateInspectionZipFile(principal, collectionId)
  try {
    return { filename, buffer: await readFile(archive.filePath) }
  } finally {
    await archive.cleanup()
  }
}

export async function generateInspectionZipFile(principal: AuthenticatedPrincipal, collectionId: string) {
  const archive = new StreamingZipWriter('attainly-inspection')
  try {
    const filename = await writeInspectionZip(principal, collectionId, archive)
    await archive.finalize()
    return { filename, archive }
  } catch (error) {
    await archive.cleanup()
    throw error
  }
}

async function writeInspectionZip(
  principal: AuthenticatedPrincipal,
  collectionId: string,
  archive: StreamingZipWriter,
) {
  requirePermission(principal, 'report:view')
  const { institutionId } = principal
  const allowedDepts = await resolveDepartmentScope(principal)

  const collection = await prisma.inspectionCollection.findUnique({
    where: { institutionId_id: { institutionId, id: collectionId } },
  })
  if (!collection) throw new Error('Inspection collection not found.')

  for (const deptId of collection.departmentIds) {
    assertDepartmentAccess(allowedDepts, deptId)
  }

  const institution = await prisma.institution.findUnique({
    where: { id: institutionId },
    select: { name: true, slug: true },
  })

  const reportSummaries: Array<{
    reportType: string
    exportedRows: number
    totalMatchedRows: number
    truncated: boolean
    countingUnit: string
  }> = []
  const failedReports: Array<{ reportType: string; reason: string }> = []
  const truncatedReports: string[] = []

  const reportTypes = (collection.reportIds.length
    ? collection.reportIds
    : ['ACHIEVEMENTS', 'EVENTS', 'RESEARCH_PUBLICATIONS']) as ReportEntityType[]
  const departmentIds = collection.departmentIds.length > 0 ? collection.departmentIds : undefined
  const academicYearIds = collection.academicYearIds.length > 0 ? collection.academicYearIds : undefined

  for (const rt of reportTypes) {
    try {
      const path = `reports/${rt.toLowerCase()}`
      const result = await addStudioReportToArchive(archive, principal, rt, {
        departmentIds,
        academicYearIds,
        includeUnverified: collection.includeUnverified,
      }, path + '.csv', path + '.xlsx')
      const isTrunc = Boolean(result.truncated)
      if (isTrunc) truncatedReports.push(rt)
      reportSummaries.push({
        reportType: rt,
        exportedRows: result.exportedRows,
        totalMatchedRows: result.totalRows ?? result.exportedRows,
        truncated: isTrunc,
        countingUnit: result.countingUnit ?? result.subtitle,
      })
    } catch (err) {
      failedReports.push({
        reportType: rt,
        reason: sanitizeActionError(err, 'Report generation failed.'),
      })
    }
  }

  // R12: Use strict intersection of principal's allowedDepts and collection.departmentIds
  const effectiveDeptIds =
    allowedDepts !== null && collection.departmentIds.length > 0
      ? allowedDepts.filter((id) => collection.departmentIds.includes(id))
      : allowedDepts !== null
        ? allowedDepts
        : collection.departmentIds.length > 0
          ? collection.departmentIds
          : null

  const candidateDocsRaw = await prisma.document.findMany({
    where: {
      institutionId,
      ...(collection.documentIds.length ? { id: { in: collection.documentIds } } : {}),
      ...(effectiveDeptIds !== null
        ? {
            owner: {
              OR: [
                { student: { departmentId: { in: effectiveDeptIds } } },
                { faculty: { departmentId: { in: effectiveDeptIds } } },
              ],
            },
          }
        : {}),
    },
    include: {
      owner: {
        select: {
          firstName: true,
          lastName: true,
          student: { select: { department: { select: { code: true } } } },
          faculty: { select: { department: { select: { code: true } } } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  })

  // Sprint 7.2.2 / 7.2.3 P01: Exclude archived certificates, optional event photos,
  // and documents attached exclusively to DRAFT or DISCARDED drafts (including
  // photographs inside AchievementDraft.eventPhotosJson), while preserving legitimate
  // independent uses on other authorized academic records.
  const excludedDocReasons = new Map<string, string>()
  if (candidateDocsRaw.length > 0 && (await hasAchievementEvidenceSchema())) {
    const docIds = candidateDocsRaw.map((d) => d.id)
    const [evRows, draftRefRows] = await Promise.all([
      prisma.achievementEvidence.findMany({
        where: { institutionId, documentId: { in: docIds } },
        select: {
          documentId: true,
          evidenceType: true,
          archivedAt: true,
        },
      }),
      prisma.$queryRaw<Array<{ doc_id: string; workflow_state: string }>>`
        SELECT DISTINCT doc_id, workflow_state
        FROM (
          SELECT "primaryCertificateDocumentId" AS doc_id, "workflowState"::text AS workflow_state
          FROM "AchievementDraft"
          WHERE "institution_id" = ${institutionId}
            AND "workflowState" IN ('DRAFT', 'DISCARDED')
            AND "primaryCertificateDocumentId" = ANY(${docIds}::text[])
          UNION ALL
          SELECT elem->>'documentId' AS doc_id, "workflowState"::text AS workflow_state
          FROM "AchievementDraft",
               jsonb_array_elements(
                 CASE WHEN jsonb_typeof(COALESCE("eventPhotosJson", '[]'::jsonb)) = 'array'
                      THEN COALESCE("eventPhotosJson", '[]'::jsonb)
                      ELSE '[]'::jsonb
                 END
               ) AS elem
          WHERE "institution_id" = ${institutionId}
            AND "workflowState" IN ('DRAFT', 'DISCARDED')
            AND elem->>'documentId' = ANY(${docIds}::text[])
        ) draft_refs
        WHERE doc_id IS NOT NULL
      `,
    ])
    const evByDoc = new Map<string, Array<{ evidenceType: string; archivedAt: Date | null }>>()
    for (const r of evRows) {
      const list = evByDoc.get(r.documentId) ?? []
      list.push(r)
      evByDoc.set(r.documentId, list)
    }
    const draftStateByDoc = new Map<string, Set<string>>()
    for (const r of draftRefRows) {
      const states = draftStateByDoc.get(r.doc_id) ?? new Set<string>()
      states.add(r.workflow_state)
      draftStateByDoc.set(r.doc_id, states)
    }
    const docById = new Map(candidateDocsRaw.map((d) => [d.id, d]))
    // Sprint 7.2.4 Part B: Verify REAL existing independent academic record references
    // rather than trusting Document.entityType alone (handles stale/deleted references).
    const paperIds = new Set<string>()
    const certIds = new Set<string>()
    const internIds = new Set<string>()
    const eventIds = new Set<string>()
    for (const d of candidateDocsRaw) {
      if (!d.entityType || !d.entityId) continue
      if (d.entityType === 'RESEARCH_PAPER' || d.entityType === 'STUDENT_RESEARCH_PAPER') paperIds.add(d.entityId)
      else if (d.entityType === 'CERTIFICATION' || d.entityType === 'STUDENT_CERTIFICATION') certIds.add(d.entityId)
      else if (d.entityType === 'INTERNSHIP' || d.entityType === 'STUDENT_INTERNSHIP') internIds.add(d.entityId)
      else if (d.entityType === 'EVENT' || d.entityType === 'EVENT_DOCUMENT') eventIds.add(d.entityId)
    }
    const [existingPapers, existingCerts, existingInterns, existingEvents] = await Promise.all([
      paperIds.size > 0
        ? prisma.studentResearchPaper.findMany({
            where: { institutionId, id: { in: [...paperIds] } },
            select: { id: true, studentProfile: { select: { userId: true, departmentId: true } } },
          })
        : Promise.resolve([]),
      certIds.size > 0
        ? prisma.studentCertification.findMany({
            where: { institutionId, id: { in: [...certIds] } },
            select: { id: true, studentProfile: { select: { userId: true, departmentId: true } } },
          })
        : Promise.resolve([]),
      internIds.size > 0
        ? prisma.studentInternship.findMany({
            where: { institutionId, id: { in: [...internIds] } },
            select: { id: true, studentProfile: { select: { userId: true, departmentId: true } } },
          })
        : Promise.resolve([]),
      eventIds.size > 0
        ? prisma.event.findMany({
            where: { institutionId, id: { in: [...eventIds] } },
            select: { id: true, departmentId: true },
          })
        : Promise.resolve([]),
    ])
    const validPaperById = new Map(existingPapers.map((r) => [r.id, r.studentProfile]))
    const validCertById = new Map(existingCerts.map((r) => [r.id, r.studentProfile]))
    const validInternById = new Map(existingInterns.map((r) => [r.id, r.studentProfile]))
    const validEventById = new Map(existingEvents.map((r) => [r.id, r.departmentId]))

    const inEffectiveDept = (deptId: string | null | undefined): boolean => {
      if (effectiveDeptIds === null) return true
      return Boolean(deptId && effectiveDeptIds.includes(deptId))
    }

    const hasVerifiedIndependentEntity = (docMeta: (typeof candidateDocsRaw)[number] | undefined): boolean => {
      if (!docMeta?.entityType || !docMeta.entityId) return false
      if (docMeta.entityType === 'RESEARCH_PAPER' || docMeta.entityType === 'STUDENT_RESEARCH_PAPER') {
        const sp = validPaperById.get(docMeta.entityId)
        return Boolean(sp && sp.userId === docMeta.ownerUserId && inEffectiveDept(sp.departmentId))
      }
      if (docMeta.entityType === 'CERTIFICATION' || docMeta.entityType === 'STUDENT_CERTIFICATION') {
        const sp = validCertById.get(docMeta.entityId)
        return Boolean(sp && sp.userId === docMeta.ownerUserId && inEffectiveDept(sp.departmentId))
      }
      if (docMeta.entityType === 'INTERNSHIP' || docMeta.entityType === 'STUDENT_INTERNSHIP') {
        const sp = validInternById.get(docMeta.entityId)
        return Boolean(sp && sp.userId === docMeta.ownerUserId && inEffectiveDept(sp.departmentId))
      }
      if (docMeta.entityType === 'EVENT' || docMeta.entityType === 'EVENT_DOCUMENT') {
        if (!validEventById.has(docMeta.entityId)) return false
        return inEffectiveDept(validEventById.get(docMeta.entityId))
      }
      return false
    }

    for (const docId of docIds) {
      const docMeta = docById.get(docId)
      const hasIndependentEntity = hasVerifiedIndependentEntity(docMeta)
      const refs = evByDoc.get(docId)
      if (refs && refs.length > 0) {
        const hasActiveCertOrSupport = refs.some(
          (r) => !r.archivedAt && r.evidenceType !== 'EVENT_PHOTO',
        )
        if (!hasActiveCertOrSupport && !hasIndependentEntity) {
          const onlyPhotos = refs.every((r) => r.evidenceType === 'EVENT_PHOTO')
          excludedDocReasons.set(
            docId,
            onlyPhotos
              ? 'Excluded: optional event photograph omitted from formal certificate export'
              : 'Excluded: archived certificate superseded by a newer active certificate',
          )
        }
      } else if (!hasIndependentEntity && draftStateByDoc.has(docId)) {
        const states = draftStateByDoc.get(docId)!
        excludedDocReasons.set(
          docId,
          states.has('DRAFT')
            ? 'Excluded: document attached only to an unsubmitted achievement draft'
            : 'Excluded: document attached only to a discarded achievement draft',
        )
      }
    }
  }

  const omittedDocuments: Array<{ id: string; originalFilename: string; reason: string }> = []
  const candidateDocs = candidateDocsRaw.filter((d) => {
    const reason = excludedDocReasons.get(d.id)
    if (reason) {
      if (collection.documentIds.includes(d.id)) {
        omittedDocuments.push({ id: d.id, originalFilename: d.originalFilename, reason })
      }
      return false
    }
    return true
  })

  const foundDocIds = new Set(candidateDocsRaw.map((d) => d.id))
  for (const reqDocId of collection.documentIds) {
    if (!foundDocIds.has(reqDocId)) {
      omittedDocuments.push({
        id: reqDocId,
        originalFilename: '(missing)',
        reason: 'Requested document not found or outside authorized department scope',
      })
    }
  }
  const evidenceManifestEntries: Array<{
    id: string
    originalFilename: string
    archivePath: string | null
    owner: string
    department: string
    entityType: string
    mimeType: string
    sizeBytes: number
    sha256: string | null
    includedBinary: boolean
    note?: string
  }> = []

  for (const d of candidateDocs) {
    const deptCode = sanitizeSegment(d.owner.student?.department?.code ?? d.owner.faculty?.department?.code ?? 'INSTITUTION')
    const entityFolder = sanitizeSegment(d.entityType ?? 'GENERAL')
    const ownerSlug = sanitizeSegment(`${d.owner.firstName}_${d.owner.lastName}`)
    const fileSlug = sanitizeSegment(d.originalFilename)
    const archivePath = `evidence/${deptCode}/${entityFolder}/${ownerSlug}_${d.id.slice(-6)}_${fileSlug}`

    let includedBinary = false
    let note: string | undefined

    if (!isDocumentDownloadAllowed(d.scanStatus, resolveScanMode())) {
      note = `Excluded: document scan status (${d.scanStatus}) is not allowed under ATTAINLY_SCAN_MODE=${resolveScanMode()}`
      omittedDocuments.push({ id: d.id, originalFilename: d.originalFilename, reason: note })
    } else {
      try {
        const token = resolveBlobReadWriteToken()
        if (!token) {
          const path = resolveLocalBlobPath(d.pathname)
          await stat(path)
          await archive.addStream(archivePath, createReadStream(path))
          includedBinary = true
        } else {
          const blobRes = await get(d.pathname, { access: 'private', token })
          if (blobRes && blobRes.statusCode === 200 && blobRes.stream) {
            await archive.addStream(archivePath, blobRes.stream)
            includedBinary = true
          } else {
            note = 'Private blob not found in storage'
            omittedDocuments.push({ id: d.id, originalFilename: d.originalFilename, reason: note })
          }
        }
      } catch (err) {
        note = sanitizeActionError(err, 'Storage retrieval unavailable.')
        omittedDocuments.push({ id: d.id, originalFilename: d.originalFilename, reason: note })
      }
    }

    evidenceManifestEntries.push({
      id: d.id,
      originalFilename: d.originalFilename,
      archivePath: includedBinary ? archivePath : null,
      owner: `${d.owner.firstName} ${d.owner.lastName}`,
      department: deptCode,
      entityType: entityFolder,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      sha256: d.sha256,
      includedBinary,
      ...(note ? { note } : {}),
    })
  }

  const generatedAt = new Date().toISOString()
  const manifest = {
    institution: institution?.name ?? 'Attainly Institution',
    collectionId: collection.id,
    title: collection.title,
    framework: collection.framework,
    verificationScope: collection.includeUnverified
      ? 'Includes provisional/unverified records'
      : 'Verified records only',
    disclaimer:
      'Attainly generates structured evidence packages and verified institutional reports. It does not calculate official accreditation grades or certify compliance.',
    generatedAt,
    complete: failedReports.length === 0 && omittedDocuments.length === 0 && truncatedReports.length === 0,
    reports: reportSummaries,
    failedReports,
    truncatedReports,
    omittedDocuments,
    evidenceDocuments: evidenceManifestEntries,
  }

  const humanIndex = [
    `# ${institution?.name ?? 'Attainly Institution'} — Inspection Evidence Package`,
    ``,
    `- **Collection:** ${collection.title}`,
    `- **Framework:** ${collection.framework}`,
    `- **Verification Scope:** ${manifest.verificationScope}`,
    `- **Completeness:** ${manifest.complete ? 'COMPLETE' : 'INCOMPLETE'}`,
    `- **Generated At:** ${generatedAt}`,
    `- **Disclaimer:** ${manifest.disclaimer}`,
    ``,
    `## Reports Included (${reportSummaries.length})`,
    ...reportSummaries.map(
      (r) =>
        `- \`reports/${r.reportType.toLowerCase()}.xlsx\` & \`.csv\` — ${r.exportedRows} exported${
          r.truncated ? ` (truncated from ${r.totalMatchedRows})` : ''
        } (${r.countingUnit})`,
    ),
    ``,
    `## Supporting Evidence Files (${evidenceManifestEntries.length})`,
    ...evidenceManifestEntries.map(
      (e) =>
        `- ${e.includedBinary ? `\`${e.archivePath}\`` : `[NOT RETRIEVED: ${e.note}]`} — ${e.originalFilename} (${e.owner}, ${e.department})`,
    ),
  ].join('\n')

  await archive.addBuffer('INDEX.md', Buffer.from(humanIndex, 'utf8'))
  await archive.addBuffer('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'))
  await archive.addBuffer('evidence/evidence-index.csv', Buffer.from(
      [
        'ID,Filename,Owner,Department,EntityType,MimeType,SizeBytes,SHA256,IncludedBinary,ArchivePath,Note',
        ...evidenceManifestEntries.map((d) =>
          [
            d.id,
            d.originalFilename,
            d.owner,
            d.department,
            d.entityType,
            d.mimeType,
            d.sizeBytes,
            d.sha256 ?? '',
            d.includedBinary,
            d.archivePath ?? '',
            d.note ?? '',
          ]
            .map((v) => `"${String(v).replace(/"/g, '""')}"`)
            .join(','),
        ),
      ].join('\r\n'),
      'utf8',
    ),
  )

  await prisma.inspectionCollection.update({
    where: { institutionId_id: { institutionId, id: collectionId } },
    data: { lastExportedAt: new Date(), status: 'EXPORTED' },
  })

  const safeSlug = collection.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)
  return `${institution?.slug ?? 'attainly'}-${collection.framework.toLowerCase()}-${safeSlug}.zip`
}
