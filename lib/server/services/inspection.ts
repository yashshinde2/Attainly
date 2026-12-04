import 'server-only'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { get } from '@vercel/blob'
import { resolveBlobReadWriteToken } from '@/lib/server/env'
import { resolveLocalBlobPath } from '@/lib/server/repositories/blob-document-storage'
import { prisma } from '@/lib/server/db'
import { requirePermission, type AuthenticatedPrincipal } from '../authorization'
import { assertDepartmentAccess, resolveDepartmentScope } from './admin-command'
import { sanitizeActionError } from '@/lib/server/api-error'
import { isDocumentDownloadAllowed } from './malware-scanner'
import { buildCsvContent } from '@/lib/report-types'
import type { ReportEntityType } from '@/lib/reporting-registry'
import { runStudioReport } from './report-studio'
import { buildNativeXlsxBuffer } from '../xlsx-export'
import { buildZipBuffer, type ZipEntryInput } from '../zip'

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

async function readStreamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) chunks.push(value)
  }
  return Buffer.concat(chunks)
}

function sanitizeSegment(s: string): string {
  return s.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'item'
}

export async function generateInspectionZipPackage(
  principal: AuthenticatedPrincipal,
  collectionId: string,
): Promise<{ filename: string; buffer: Buffer }> {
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

  const entries: ZipEntryInput[] = []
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
      const result = await runStudioReport(principal, rt, {
        departmentIds,
        academicYearIds,
        includeUnverified: collection.includeUnverified,
        exportAll: true,
      })
      const csv = buildCsvContent(result)
      const xlsx = await buildNativeXlsxBuffer(result)
      entries.push({ name: `reports/${rt.toLowerCase()}.csv`, data: Buffer.from(csv, 'utf8') })
      entries.push({ name: `reports/${rt.toLowerCase()}.xlsx`, data: xlsx })
      const isTrunc = Boolean(result.truncated)
      if (isTrunc) truncatedReports.push(rt)
      reportSummaries.push({
        reportType: rt,
        exportedRows: result.rows.length,
        totalMatchedRows: result.totalRows ?? result.rows.length,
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

  const candidateDocs = await prisma.document.findMany({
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

  const omittedDocuments: Array<{ id: string; originalFilename: string; reason: string }> = []
  const foundDocIds = new Set(candidateDocs.map((d) => d.id))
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

    if (!isDocumentDownloadAllowed(d.scanStatus, true)) {
      note = `Excluded: document scan status (${d.scanStatus}) is not CLEAN`
      omittedDocuments.push({ id: d.id, originalFilename: d.originalFilename, reason: note })
    } else {
      try {
        const token = resolveBlobReadWriteToken()
        if (!token) {
          const fileBuf = await readFile(resolveLocalBlobPath(d.pathname))
          entries.push({ name: archivePath, data: fileBuf })
          includedBinary = true
        } else {
          const blobRes = await get(d.pathname, { access: 'private', token })
          if (blobRes && blobRes.statusCode === 200 && blobRes.stream) {
            const fileBuf = await readStreamToBuffer(blobRes.stream)
            entries.push({ name: archivePath, data: fileBuf })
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

  entries.push({ name: 'INDEX.md', data: Buffer.from(humanIndex, 'utf8') })
  entries.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') })
  entries.push({
    name: 'evidence/evidence-index.csv',
    data: Buffer.from(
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
  })

  await prisma.inspectionCollection.update({
    where: { institutionId_id: { institutionId, id: collectionId } },
    data: { lastExportedAt: new Date(), status: 'EXPORTED' },
  })

  const safeSlug = collection.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)
  return {
    filename: `${institution?.slug ?? 'attainly'}-${collection.framework.toLowerCase()}-${safeSlug}.zip`,
    buffer: buildZipBuffer(entries),
  }
}
