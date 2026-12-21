import { createHash } from 'crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import React from 'react'
import { Document as PdfDocument, Page as PdfPage, Text as PdfText, renderToBuffer } from '@react-pdf/renderer'
import { hash } from 'bcryptjs'
import { put } from '@vercel/blob'
import type { PrismaClient } from '@/generated/prisma/client'
import { CANONICAL_PERMISSIONS, CANONICAL_ROLE_DEFINITIONS } from '@/lib/rbac/canonical-roles'
import { resolveBlobReadWriteToken } from '@/lib/server/env'
import { resolveLocalBlobPath } from '@/lib/server/repositories/blob-document-storage'
import { scanDocumentBuffer, type DocumentScanStatus } from '@/lib/server/services/malware-scanner'
import {
  DEFAULT_DEMO_SEED_CONFIG,
  resolveDemoSeedCredentials,
  type DemoSeedConfig,
  type DepartmentSpec,
} from './config'
import {
  DEPT_CONTENT,
  MAHARASHTRA_CITIES,
  MAHARASHTRA_FIRST_NAMES,
  MAHARASHTRA_LAST_NAMES,
} from './content'
import {
  DEFAULT_MANIFEST_PATH,
  demoId,
  mulberry32,
  readManifest,
  writeManifest,
  type DemoSeedManifest,
} from './manifest'
import { validateDypsemDataset } from './validator'

const ACHIEVEMENT_CATEGORIES = [
  { code: 'TECHNICAL', name: 'Technical Events', subcategories: ['Coding Contest', 'Paper Presentation', 'Tech Symposium', 'Robotics'], sortOrder: 1 },
  { code: 'HACKATHON', name: 'Hackathons', subcategories: ['24-Hour Hackathon', 'Smart India Hackathon', 'Ideathon', 'Buildathon'], sortOrder: 2 },
  { code: 'SPORTS', name: 'Sports', subcategories: ['Athletics', 'Team Sports', 'Indoor Games', 'Inter-University'], sortOrder: 3 },
  { code: 'CULTURAL', name: 'Cultural Activities', subcategories: ['Music', 'Dance', 'Drama & Theatre', 'Fine Arts & Literature'], sortOrder: 4 },
  { code: 'ACADEMIC', name: 'Academics', subcategories: ['Merit Scholarship', 'Dean’s List', 'Olympiad', 'Quiz Competition'], sortOrder: 5 },
  { code: 'SOCIAL_SERVICE', name: 'Social Service', subcategories: ['NSS', 'NCC', 'Community Outreach', 'Environmental Drive'], sortOrder: 6 },
  { code: 'ENTREPRENEURSHIP', name: 'Entrepreneurship', subcategories: ['Startup Pitch', 'E-Cell', 'Incubation', 'Business Plan'], sortOrder: 7 },
  { code: 'LEADERSHIP', name: 'Leadership', subcategories: ['Student Council', 'Club President', 'Event Convener', 'Class Representative'], sortOrder: 8 },
  { code: 'PROFESSIONAL', name: 'Professional Activities', subcategories: ['IEEE / ACM Chapter', 'Open Source', 'Industry Workshop', 'Mentorship'], sortOrder: 9 },
]

async function chunkInsert<T>(
  items: T[],
  fn: (batch: T[]) => Promise<unknown>,
  chunkSize = 400,
): Promise<void> {
  for (let i = 0; i < items.length; i += chunkSize) {
    await fn(items.slice(i, i + chunkSize))
  }
}

function clampDateToRef(date: Date, refDate: Date): Date {
  return date.getTime() > refDate.getTime() ? refDate : date
}

function mapCategoryCodeToLegacy(code: string): 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL' {
  if (code === 'TECHNICAL' || code === 'HACKATHON') return 'TECHNICAL'
  if (code === 'SPORTS') return 'SPORTS'
  if (code === 'CULTURAL') return 'CULTURAL'
  return 'NON_TECHNICAL'
}

async function buildSyntheticPdfBytes(label: string): Promise<Buffer> {
  const e = React.createElement
  const doc = e(
    PdfDocument,
    null,
    e(
      PdfPage,
      { size: 'A4' },
      e(PdfText, null, `DEMO / NOT VALID AS OFFICIAL EVIDENCE - ${label}`),
    ),
  )
  return renderToBuffer(doc)
}

async function createRealSyntheticEvidenceFile(
  pathname: string,
  label: string,
  blobToken: string | undefined,
): Promise<{
  pathname: string
  sizeBytes: number
  sha256: string
  scanStatus: DocumentScanStatus
  scannedAt: Date | null
}> {
  const bytes = await buildSyntheticPdfBytes(label)
  const scan = await scanDocumentBuffer(bytes)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  let storedPath = pathname
  if (blobToken) {
    if (scan.status !== 'CLEAN') {
      throw new Error(`Refusing to upload non-CLEAN synthetic evidence (${scan.status}) to private Blob storage.`)
    }
    const blob = await put(pathname, bytes, { access: 'private', contentType: 'application/pdf', token: blobToken })
    storedPath = blob.pathname
  } else {
    const localPath = resolveLocalBlobPath(pathname)
    fs.mkdirSync(path.dirname(localPath), { recursive: true })
    fs.writeFileSync(localPath, bytes)
  }
  return {
    pathname: storedPath,
    sizeBytes: bytes.length,
    sha256,
    scanStatus: scan.status,
    scannedAt: scan.status === 'CLEAN' ? new Date() : null,
  }
}

export interface SeedResult {
  manifest: DemoSeedManifest
  durationMs: number
  dryRun?: boolean
}

export async function generateDypsemDemoDataset(
  rootPrisma: PrismaClient,
  config: DemoSeedConfig = DEFAULT_DEMO_SEED_CONFIG,
  options?: {
    manifestPath?: string
    dryRun?: boolean
    includeControlTenant?: boolean
    targetFingerprint?: string
    targetHost?: string
    targetDatabase?: string
    injectFailureStage?: 'after_institution' | 'after_departments' | 'after_users' | 'before_commit'
  },
): Promise<SeedResult> {
  const isProd = process.env.NODE_ENV === 'production' || process.env.ATTAINLY_ENV === 'production'
  const isLiveFlag = process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED === 'true'
  const isDemoFlag = process.env.ATTAINLY_ALLOW_DEMO_SEED === 'true'
  const isLiveMode = isProd || isLiveFlag

  if (isLiveMode && !isDemoFlag) {
    throw new Error('Demo seed generator is blocked in live/production mode unless ATTAINLY_ALLOW_DEMO_SEED=true and ATTAINLY_ALLOW_LIVE_DEMO_SEED=true.')
  }

  const manifestPath = options?.manifestPath ?? DEFAULT_MANIFEST_PATH
  const existingManifest = readManifest(manifestPath)
  if (existingManifest && existingManifest.institutionId !== config.institution.id) {
    throw new Error(`Manifest collision: existing manifest belongs to ${existingManifest.institutionId}, not ${config.institution.id}.`)
  }
  if (existingManifest?.targetFingerprint && options?.targetFingerprint && existingManifest.targetFingerprint !== options.targetFingerprint) {
    throw new Error('Manifest target mismatch: existing manifest is bound to a different database target.')
  }

  const startedAt = Date.now()
  const refDate = new Date(`${config.referenceDate}T12:00:00.000Z`)
  const includeControlTenant = isLiveMode ? false : (options?.includeControlTenant ?? true)
  const effectiveAllowlistedEmails = includeControlTenant
    ? config.allowlistedEmails
    : config.allowlistedEmails.filter((email) => !email.endsWith(`@${config.controlInstitution.emailDomain}`))
  const allowlistedSet = new Set(effectiveAllowlistedEmails)
  const requireExternal = isLiveMode || isDemoFlag
  const allowlistedCreds = resolveDemoSeedCredentials({
    allowlistedEmails: effectiveAllowlistedEmails,
    overrides: config.allowlistedCredentials,
    requireExternal,
  })
  const instId = config.institution.id

  const checkFreshInstitutionCollisions = async (db: PrismaClient) => {
    const existingInst = await db.institution.findFirst({
      where: { OR: [{ id: instId }, { slug: config.institution.slug }] },
      select: { id: true, slug: true },
    })
    if (existingInst) {
      throw new Error(
        `Live reseed is disabled: institution (${existingInst.slug}) already exists. Only one-time fresh-institution live seed is permitted.`,
      )
    }
    const existingUsers = await db.user.count({
      where: { email: { in: effectiveAllowlistedEmails } },
    })
    if (existingUsers > 0) {
      throw new Error('Live seed aborted: one or more allowlisted demo emails already exist in target database.')
    }
  }

  // G02: Run actual collision checks in BOTH dry-run and live execution before any writes
  if (isLiveMode) {
    await checkFreshInstitutionCollisions(rootPrisma)
  }

  if (options?.dryRun) {
    const dryManifest: DemoSeedManifest = {
      seedVersion: config.seedVersion,
      generatedAt: new Date().toISOString(),
      baselineTimestamp: existingManifest?.baselineTimestamp ?? existingManifest?.generatedAt ?? new Date().toISOString(),
      ...(options.targetFingerprint ? { targetFingerprint: options.targetFingerprint } : {}),
      ...(options.targetHost ? { targetHost: options.targetHost } : {}),
      ...(options.targetDatabase ? { targetDatabase: options.targetDatabase } : {}),
      referenceDate: config.referenceDate,
      institutionId: config.institution.id,
      controlInstitutionId: config.controlInstitution.id,
      counts: {
        departments: config.departments.length,
        courses: 4,
        academicYears: config.academicYears.length,
        batches: config.batches.length,
        users: 1292 + (includeControlTenant ? 2 : 0),
        students: 1200,
        faculty: 90,
        events: config.eventsTarget,
        participations: config.participationsTarget,
        achievements: 2401,
        documents: 0,
        verifications: 40,
        dataRequests: 10,
        inspections: 2,
        exportJobs: 1,
        importJobs: 1,
      },
      ids: {
        institutionIds: includeControlTenant ? [config.institution.id, config.controlInstitution.id] : [config.institution.id],
        userIds: [],
        eventIds: [],
        documentIds: [],
        inspectionIds: [],
        dataRequestIds: [],
        exportJobIds: [],
        importJobIds: [],
      },
      credentials: [],
    }
    return { manifest: dryManifest, durationMs: 0, dryRun: true }
  }
  const hashForAllowlisted = async (email: string): Promise<string | null> => {
    if (!allowlistedSet.has(email)) return null
    const secret = allowlistedCreds[email]
    if (!secret || secret.length < 12) {
      throw new Error(`Missing or weak independent credential for allowlisted demo account: ${email}`)
    }
    return hash(secret, 10)
  }

  const runSeedBody = async (prisma: PrismaClient): Promise<DemoSeedManifest> => {
  // 1. Institution + InstitutionConfig (create-only in live mode; idempotent upsert in local test mode)
  if (isLiveMode) {
    await prisma.institution.create({
      data: { id: instId, name: config.institution.name, slug: config.institution.slug },
    })
    await prisma.institutionConfig.create({
      data: {
        institutionId: instId,
        reportHeaderTitle: config.institution.name,
        reportHeaderSubtitle: `${config.demoBannerText} | ${config.institution.location}`,
        brandPrimaryColor: '#1E3A8A',
        studentIdLabel: 'PRN / Enrollment Number',
        facultyIdLabel: 'Employee Code',
        academicYearStartMonth: 7,
        gradingScaleType: 'CGPA_10',
        gradingScaleMax: 10,
        requireEvidenceForClaims: false,
      },
    })
  } else {
    await prisma.institution.upsert({
      where: { id: instId },
      update: {},
      create: { id: instId, name: config.institution.name, slug: config.institution.slug },
    })
    await prisma.institutionConfig.upsert({
      where: { institutionId: instId },
      update: {},
      create: {
        institutionId: instId,
        reportHeaderTitle: config.institution.name,
        reportHeaderSubtitle: `${config.demoBannerText} | ${config.institution.location}`,
        brandPrimaryColor: '#1E3A8A',
        studentIdLabel: 'PRN / Enrollment Number',
        facultyIdLabel: 'Employee Code',
        academicYearStartMonth: 7,
        gradingScaleType: 'CGPA_10',
        gradingScaleMax: 10,
        requireEvidenceForClaims: false,
      },
    })
  }
  if (options?.injectFailureStage === 'after_institution') {
    throw new Error('Injected seed failure at stage: after_institution')
  }

  // 2. Permissions & Roles (AUD-12: strictly canonical role registry)
  await prisma.permission.createMany({
    data: CANONICAL_PERMISSIONS.map((p) => ({
      id: demoId('perm', `${instId}:${p.key}`),
      institutionId: instId,
      key: p.key,
      description: p.description,
    })),
    skipDuplicates: true,
  })
  const dbPerms = await prisma.permission.findMany({ where: { institutionId: instId }, select: { id: true, key: true } })
  const permMap = new Map(dbPerms.map((p) => [p.key, p.id]))

  const roleMap = new Map<string, string>()
  for (const r of CANONICAL_ROLE_DEFINITIONS) {
    const role = isLiveMode
      ? await prisma.role.create({
          data: { id: demoId('role', `${instId}:${r.key}`), institutionId: instId, key: r.key, name: r.name },
        })
      : await prisma.role.upsert({
          where: { institutionId_key: { institutionId: instId, key: r.key } },
          update: {},
          create: { id: demoId('role', `${instId}:${r.key}`), institutionId: instId, key: r.key, name: r.name },
        })
    roleMap.set(r.key, role.id)
    await prisma.rolePermission.createMany({
      data: r.permissions
        .map((pk) => permMap.get(pk))
        .filter((pid): pid is string => Boolean(pid))
        .map((permissionId) => ({
          institutionId: instId,
          roleId: role.id,
          permissionId,
        })),
      skipDuplicates: true,
    })
  }

  // 3. Achievement & Event Categories
  await prisma.achievementCategoryConfig.createMany({
    data: ACHIEVEMENT_CATEGORIES.map((c) => ({
      id: demoId('acat', `${instId}:${c.code}`),
      institutionId: instId,
      code: c.code,
      name: c.name,
      subcategories: c.subcategories,
      sortOrder: c.sortOrder,
      isActive: true,
    })),
    skipDuplicates: true,
  })
  await prisma.eventCategoryConfig.createMany({
    data: ACHIEVEMENT_CATEGORIES.map((c) => ({
      id: demoId('ecat', `${instId}:${c.code}`),
      institutionId: instId,
      code: c.code,
      label: c.name,
      isActive: true,
    })),
    skipDuplicates: true,
  })

  // 4. Academic Years
  const academicYearMap = new Map<string, string>()
  for (const ay of config.academicYears) {
    const row = isLiveMode
      ? await prisma.academicYear.create({
          data: {
            id: demoId('ay', `${instId}:${ay.label}`),
            institutionId: instId,
            label: ay.label,
            startDate: new Date(ay.startDate),
            endDate: new Date(ay.endDate),
            isCurrent: ay.isCurrent,
          },
        })
      : await prisma.academicYear.upsert({
          where: { institutionId_label: { institutionId: instId, label: ay.label } },
          update: { isCurrent: ay.isCurrent },
          create: {
            id: demoId('ay', `${instId}:${ay.label}`),
            institutionId: instId,
            label: ay.label,
            startDate: new Date(ay.startDate),
            endDate: new Date(ay.endDate),
            isCurrent: ay.isCurrent,
          },
        })
    academicYearMap.set(ay.label, row.id)
  }

  // 5. Departments & Courses
  const deptMap = new Map<DepartmentSpec['code'], string>()
  const courseMap = new Map<DepartmentSpec['code'], string>()
  for (const d of config.departments) {
    const dept = isLiveMode
      ? await prisma.department.create({
          data: {
            id: demoId('dept', `${instId}:${d.code}`),
            institutionId: instId,
            code: d.code,
            name: d.name,
          },
        })
      : await prisma.department.upsert({
          where: { institutionId_code: { institutionId: instId, code: d.code } },
          update: { name: d.name },
          create: {
            id: demoId('dept', `${instId}:${d.code}`),
            institutionId: instId,
            code: d.code,
            name: d.name,
          },
        })
    deptMap.set(d.code, dept.id)

    if (d.courseCode && d.courseName) {
      const course = isLiveMode
        ? await prisma.course.create({
            data: {
              id: demoId('course', `${instId}:${d.courseCode}`),
              institutionId: instId,
              departmentId: dept.id,
              code: d.courseCode,
              name: d.courseName,
              description: `${d.courseName} — ${config.institution.name} (Synthetic)`,
            },
          })
        : await prisma.course.upsert({
            where: { institutionId_code: { institutionId: instId, code: d.courseCode } },
            update: { name: d.courseName, departmentId: dept.id },
            create: {
              id: demoId('course', `${instId}:${d.courseCode}`),
              institutionId: instId,
              departmentId: dept.id,
              code: d.courseCode,
              name: d.courseName,
              description: `${d.courseName} — ${config.institution.name} (Synthetic)`,
            },
          })
      courseMap.set(d.code, course.id)
    }
  }

  // Batches
  await prisma.batch.createMany({
    data: config.batches.map((b) => ({
      id: demoId('batch', `${instId}:${b.batchLabel}`),
      institutionId: instId,
      name: `${b.batchLabel} (${b.yearLabel})`,
      admissionYear: b.admissionYear,
    })),
    skipDuplicates: true,
  })

  // 6. Admin & Department Coordinator Users
  if (options?.injectFailureStage === 'after_departments') {
    throw new Error('Injected seed failure at stage: after_departments')
  }
  const adminUserId = demoId('user', `${instId}:admin`)
  const coordCseUserId = demoId('user', `${instId}:coord:CSE`)
  const userIds: string[] = [adminUserId, coordCseUserId]

  const staffUsers = [
    {
      id: adminUserId,
      institutionId: instId,
      roleId: roleMap.get('INSTITUTION_ADMIN')!,
      email: `admin@${config.institution.emailDomain}`,
      passwordHash: await hashForAllowlisted(`admin@${config.institution.emailDomain}`),
      firstName: 'Dr. Rajendra',
      lastName: 'Kulkarni',
      isActive: true,
      mustChangePassword: false,
    },
    {
      id: coordCseUserId,
      institutionId: instId,
      roleId: roleMap.get('DEPARTMENT_COORDINATOR')!,
      email: `coordinator.cse@${config.institution.emailDomain}`,
      passwordHash: await hashForAllowlisted(`coordinator.cse@${config.institution.emailDomain}`),
      firstName: 'Prof. Snehal',
      lastName: 'Deshmukh',
      isActive: true,
      mustChangePassword: false,
    },
  ]
  await prisma.user.createMany({ data: staffUsers, skipDuplicates: true })
  await prisma.department.update({
    where: { institutionId_id: { institutionId: instId, id: deptMap.get('CSE')! } },
    data: { coordinatorUserId: coordCseUserId },
  })

  // 7. Faculty (90 total: CSE 36, DSE 14, ETC 14, EE 14, GE 12)
  const facultyUsers: Array<{
    id: string; institutionId: string; roleId: string; email: string; passwordHash: string | null;
    firstName: string; lastName: string; isActive: boolean; mustChangePassword: boolean;
  }> = []
  const facultyProfiles: Array<Record<string, unknown>> = []
  const facultyEdus: Array<Record<string, unknown>> = []
  const facultyExps: Array<Record<string, unknown>> = []
  const facultyCerts: Array<Record<string, unknown>> = []
  const facultyPapers: Array<Record<string, unknown>> = []
  const facultyPatents: Array<Record<string, unknown>> = []
  const facultyFdps: Array<Record<string, unknown>> = []
  const facultyLoads: Array<Record<string, unknown>> = []
  const facultyGrants: Array<Record<string, unknown>> = []
  const facultyConsults: Array<Record<string, unknown>> = []
  const facultyContribs: Array<Record<string, unknown>> = []

  const designations = ['Professor', 'Associate Professor', 'Assistant Professor', 'Assistant Professor', 'Lecturer']
  const facultyByDept = new Map<DepartmentSpec['code'], string[]>()
  let richFacultyUserId = ''

  let facGlobalIdx = 0
  for (const deptSpec of config.departments) {
    const deptId = deptMap.get(deptSpec.code)!
    const dc = DEPT_CONTENT[deptSpec.code]
    const list: string[] = []
    for (let i = 0; i < deptSpec.facultyTarget; i++) {
      facGlobalIdx++
      const isRich = deptSpec.code === 'CSE' && i === 0
      const uid = demoId('user', `${instId}:fac:${deptSpec.code}:${i}`)
      const fpid = demoId('fprof', `${instId}:${deptSpec.code}:${i}`)
      userIds.push(uid)
      list.push(uid)
      if (isRich) richFacultyUserId = uid

      const firstName = MAHARASHTRA_FIRST_NAMES[(facGlobalIdx * 7 + i) % MAHARASHTRA_FIRST_NAMES.length]
      const lastName = MAHARASHTRA_LAST_NAMES[(facGlobalIdx * 11 + i) % MAHARASHTRA_LAST_NAMES.length]
      const email = isRich
        ? `faculty.cse.rich@${config.institution.emailDomain}`
        : `faculty.${deptSpec.code.toLowerCase()}.${String(i + 1).padStart(2, '0')}@${config.institution.emailDomain}`

      const facAllowlisted = allowlistedSet.has(email)
      facultyUsers.push({
        id: uid,
        institutionId: instId,
        roleId: roleMap.get('FACULTY')!,
        email,
        passwordHash: await hashForAllowlisted(email),
        firstName: isRich ? 'Dr. Milind' : firstName,
        lastName: isRich ? 'Joshi' : lastName,
        isActive: facAllowlisted,
        mustChangePassword: false,
      })

      const joiningYear = 2016 + (i % 9)
      const designation = isRich ? 'Professor' : designations[i % designations.length]
      facultyProfiles.push({
        id: fpid,
        institutionId: instId,
        userId: uid,
        employeeId: `DEMO-FAC-${deptSpec.code}-${String(i + 1).padStart(3, '0')}`,
        departmentId: deptId,
        designation,
        employmentStatus: 'ACTIVE',
        employmentType: i % 6 === 0 ? 'Contract' : 'Regular',
        joiningDate: new Date(`${joiningYear}-07-15T00:00:00.000Z`),
        specialization: dc.facultySpecializations[i % dc.facultySpecializations.length],
        bio: `${designation} in ${deptSpec.name} at ${config.institution.name} (Synthetic Demo Profile).`,
        phone: `+91-90000${String(10000 + facGlobalIdx).slice(1)}`,
        office: `${deptSpec.code} Block, Room ${101 + (i % 12)}`,
      })

      facultyEdus.push({
        id: demoId('fedu', `${fpid}:1`),
        institutionId: instId,
        facultyProfileId: fpid,
        qualification: i % 3 === 0 ? 'Ph.D. in Engineering' : 'M.Tech',
        institutionName: 'Shivaji University / Western Technical Institute (Demo)',
        fieldOfStudy: deptSpec.name,
        yearCompleted: Math.max(2008, joiningYear - 1),
      })

      facultyExps.push({
        id: demoId('fexp', `${fpid}:1`),
        institutionId: instId,
        facultyProfileId: fpid,
        type: 'TEACHING',
        organization: config.institution.name,
        title: designation,
        startDate: new Date(`${joiningYear}-07-15T00:00:00.000Z`),
      })

      facultyLoads.push({
        id: demoId('fload', `${fpid}:1`),
        institutionId: instId,
        facultyProfileId: fpid,
        academicYear: '2026-27',
        semester: deptSpec.code === 'GE' ? 1 : (i % 2 === 0 ? 3 : 5),
        subjectName: `${deptSpec.code} Core Subject ${1 + (i % 4)}`,
        subjectCode: `${deptSpec.code}${301 + (i % 4)}`,
        hoursPerWeek: 4,
        studentCount: 60,
      })

      if (i % 2 === 0 || isRich) {
        const paper = dc.publications[i % dc.publications.length]
        facultyPapers.push({
          id: demoId('fpaper', `${fpid}:1`),
          institutionId: instId,
          facultyProfileId: fpid,
          title: `${paper.title} (${deptSpec.code}-${i + 1})`,
          publication: paper.venue,
          doi: `DEMO-DOI-10.9999/dypsem.fac.${deptSpec.code.toLowerCase()}.${i + 1}`,
          publishedAt: clampDateToRef(new Date(`${2024 + (i % 3)}-03-15T00:00:00.000Z`), refDate),
          verificationStatus: 'VERIFIED',
          verifiedByUserId: adminUserId,
          verifiedAt: refDate,
        })
      }

      if (i % 3 === 0 || isRich) {
        const fdp = dc.fdps[i % dc.fdps.length]
        facultyFdps.push({
          id: demoId('ffdp', `${fpid}:1`),
          institutionId: instId,
          facultyProfileId: fpid,
          departmentId: deptId,
          programType: 'FDP',
          title: fdp.title,
          organizer: fdp.organizer,
          mode: i % 2 === 0 ? 'OFFLINE' : 'ONLINE',
          durationDays: 5,
          startDate: new Date('2025-11-10T00:00:00.000Z'),
          endDate: new Date('2025-11-14T00:00:00.000Z'),
          verificationStatus: 'VERIFIED',
          verifiedByUserId: adminUserId,
          verifiedAt: refDate,
        })
      }

      if (isRich || i === 1) {
        facultyCerts.push({
          id: demoId('fcert', `${fpid}:1`),
          institutionId: instId,
          facultyProfileId: fpid,
          name: 'Outcome-Based Education Accreditation Mentor (Synthetic)',
          issuer: 'National Engineering Teaching Guild (Demo)',
          issuedAt: new Date('2025-05-12T00:00:00.000Z'),
          verificationStatus: 'VERIFIED',
          verifiedByUserId: adminUserId,
          verifiedAt: refDate,
        })
        if (dc.patents.length > 0) {
          facultyPatents.push({
            id: demoId('fpat', `${fpid}:1`),
            institutionId: instId,
            facultyProfileId: fpid,
            title: dc.patents[0].title,
            patentNumber: `DEMO-IN-2025-${deptSpec.code}-${i + 1}`,
            status: 'PUBLISHED',
            filedAt: new Date('2025-08-20T00:00:00.000Z'),
            verificationStatus: 'VERIFIED',
            verifiedByUserId: adminUserId,
            verifiedAt: refDate,
          })
        }
        if (dc.grants.length > 0) {
          facultyGrants.push({
            id: demoId('fgrant', `${fpid}:1`),
            institutionId: instId,
            facultyProfileId: fpid,
            departmentId: deptId,
            title: dc.grants[0].title,
            fundingAgency: dc.grants[0].agency,
            grantNumber: `DEMO-GR-${deptSpec.code}-2025`,
            amount: 'INR 4,50,000 (Synthetic)',
            role: 'PI',
            status: 'ONGOING',
            startDate: new Date('2025-04-01T00:00:00.000Z'),
            verificationStatus: 'VERIFIED',
            verifiedByUserId: adminUserId,
            verifiedAt: refDate,
          })
        }
        if (dc.consultancies.length > 0) {
          facultyConsults.push({
            id: demoId('fcons', `${fpid}:1`),
            institutionId: instId,
            facultyProfileId: fpid,
            departmentId: deptId,
            title: dc.consultancies[0].title,
            clientOrganization: dc.consultancies[0].client,
            role: 'Lead Consultant',
            amount: 'INR 1,25,000 (Synthetic)',
            startDate: new Date('2025-09-01T00:00:00.000Z'),
            verificationStatus: 'VERIFIED',
            verifiedByUserId: adminUserId,
            verifiedAt: refDate,
          })
        }
        facultyContribs.push({
          id: demoId('fcontrib', `${fpid}:1`),
          institutionId: instId,
          facultyProfileId: fpid,
          departmentId: deptId,
          contributionType: 'COMMITTEE',
          title: 'Department NBA/NAAC Criterion Coordinator (Synthetic)',
          organizationOrBody: config.institution.name,
          role: 'Coordinator',
          startDate: new Date('2024-07-01T00:00:00.000Z'),
          verificationStatus: 'VERIFIED',
          verifiedByUserId: adminUserId,
          verifiedAt: refDate,
        })
      }
    }
    facultyByDept.set(deptSpec.code, list)
  }

  await chunkInsert(facultyUsers, (b) => prisma.user.createMany({ data: b, skipDuplicates: true }))
  await chunkInsert(facultyProfiles, (b) => prisma.facultyProfile.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyEdus, (b) => prisma.facultyEducation.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyExps, (b) => prisma.facultyExperience.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyLoads, (b) => prisma.facultyTeachingLoad.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyPapers, (b) => prisma.facultyResearchPaper.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyFdps, (b) => prisma.facultyDevelopmentProgram.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyCerts, (b) => prisma.facultyCertification.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyPatents, (b) => prisma.facultyPatent.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyGrants, (b) => prisma.facultyResearchGrant.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyConsults, (b) => prisma.facultyConsultancy.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(facultyContribs, (b) => prisma.facultyContribution.createMany({ data: b as never, skipDuplicates: true }))

  // 8. Students (1,200 total: 300/batch -> 150 CSE, 50 DSE, 50 ETC, 50 EE)
  const studentUsers: Array<Record<string, unknown>> = []
  const studentProfiles: Array<Record<string, unknown>> = []
  const studentSemesters: Array<Record<string, unknown>> = []
  const studentEdus: Array<Record<string, unknown>> = []
  const studentSkills: Array<Record<string, unknown>> = []
  const studentProjects: Array<Record<string, unknown>> = []
  const studentInternships: Array<Record<string, unknown>> = []
  const studentCerts: Array<Record<string, unknown>> = []
  const studentPapers: Array<Record<string, unknown>> = []
  const studentPatents: Array<Record<string, unknown>> = []
  const studentPlacements: Array<Record<string, unknown>> = []
  const achievements: Array<Record<string, unknown>> = []
  const documents: Array<Record<string, unknown>> = []
  const auditLogs: Array<Record<string, unknown>> = []
  const verificationAssignments: Array<Record<string, unknown>> = []

  const studentsByDept = new Map<'CSE' | 'DSE' | 'ETC' | 'EE', Array<{ userId: string; profileId: string; deptId: string; deptCode: 'CSE' | 'DSE' | 'ETC' | 'EE'; courseId: string; admissionYear: number }>>([
    ['CSE', []], ['DSE', []], ['ETC', []], ['EE', []],
  ])
  const certIdByProfileId = new Map<string, string>()

  const deptReviewerByCode = new Map<DepartmentSpec['code'], string>([
    ['CSE', coordCseUserId],
    ['DSE', facultyByDept.get('DSE')![0]],
    ['ETC', facultyByDept.get('ETC')![0]],
    ['EE', facultyByDept.get('EE')![0]],
    ['GE', facultyByDept.get('GE')![0]],
  ])

  let richStudentUserId = ''
  let emptyStudentUserId = ''
  let studentGlobalIdx = 0

  for (const batch of config.batches) {
    for (const deptCode of ['CSE', 'DSE', 'ETC', 'EE'] as const) {
      const count = batch.perDeptCounts[deptCode]
      const deptId = deptMap.get(deptCode)!
      const courseId = courseMap.get(deptCode)!
      const dc = DEPT_CONTENT[deptCode]

      for (let i = 0; i < count; i++) {
        studentGlobalIdx++
        const isRichStudent = batch.admissionYear === 2023 && deptCode === 'CSE' && i === 0
        const isEmptyStudent = batch.admissionYear === 2026 && deptCode === 'CSE' && i === 0

        const uid = demoId('user', `${instId}:stu:${batch.admissionYear}:${deptCode}:${i}`)
        const spid = demoId('sprof', `${instId}:${batch.admissionYear}:${deptCode}:${i}`)
        userIds.push(uid)
        studentsByDept.get(deptCode)!.push({
          userId: uid,
          profileId: spid,
          deptId,
          deptCode,
          courseId,
          admissionYear: batch.admissionYear,
        })

        if (isRichStudent) richStudentUserId = uid
        if (isEmptyStudent) emptyStudentUserId = uid

        const firstName = isRichStudent
          ? 'Aarav'
          : isEmptyStudent
            ? 'Tanvi'
            : MAHARASHTRA_FIRST_NAMES[(studentGlobalIdx * 13 + i) % MAHARASHTRA_FIRST_NAMES.length]
        const lastName = isRichStudent
          ? 'Patil'
          : isEmptyStudent
            ? 'Sawant'
            : MAHARASHTRA_LAST_NAMES[(studentGlobalIdx * 17 + i) % MAHARASHTRA_LAST_NAMES.length]

        const email = isRichStudent
          ? `student.cse.rich@${config.institution.emailDomain}`
          : isEmptyStudent
            ? `student.cse.empty@${config.institution.emailDomain}`
            : `stu.${batch.admissionYear}.${deptCode.toLowerCase()}.${String(i + 1).padStart(3, '0')}@${config.institution.emailDomain}`

        const city = MAHARASHTRA_CITIES[studentGlobalIdx % MAHARASHTRA_CITIES.length]

        const stuAllowlisted = allowlistedSet.has(email)
        studentUsers.push({
          id: uid,
          institutionId: instId,
          roleId: roleMap.get('STUDENT')!,
          email,
          passwordHash: await hashForAllowlisted(email),
          firstName,
          lastName,
          isActive: stuAllowlisted,
          mustChangePassword: false,
        })

        studentProfiles.push({
          id: spid,
          institutionId: instId,
          userId: uid,
          enrollmentNumber: `DEMO-${batch.admissionYear}-${deptCode}-${String(i + 1).padStart(3, '0')}`,
          departmentId: deptId,
          courseId,
          admissionYear: batch.admissionYear,
          currentSemester: batch.currentSemester,
          batchLabel: batch.batchLabel,
          division: i % 2 === 0 ? 'A' : 'B',
          academicStatus: 'ACTIVE',
          phone: `+91-90001${String(10000 + studentGlobalIdx).slice(1)}`,
          address: `${city}, Maharashtra, India (Synthetic Address)`,
          bio: isEmptyStudent
            ? null
            : `${batch.yearLabel} ${deptCode} undergraduate at ${config.institution.name} (Synthetic Profile).`,
          linkedinUrl: isEmptyStudent ? null : `https://example.demo/in/${deptCode.toLowerCase()}-${studentGlobalIdx}`,
          githubUrl: isEmptyStudent ? null : `https://example.demo/git/${deptCode.toLowerCase()}-${studentGlobalIdx}`,
        })

        if (isEmptyStudent) continue

        // Education (10th, 12th)
        studentEdus.push(
          {
            id: demoId('sedu', `${spid}:10`),
            institutionId: instId,
            studentProfileId: spid,
            level: 'TENTH',
            institutionName: `${city} High School (Synthetic)`,
            boardOrUniversity: 'Maharashtra State Board (SSC)',
            score: `${(78 + (studentGlobalIdx % 18)).toFixed(1)}%`,
            startYear: batch.admissionYear - 4,
            endYear: batch.admissionYear - 2,
          },
          {
            id: demoId('sedu', `${spid}:12`),
            institutionId: instId,
            studentProfileId: spid,
            level: 'TWELFTH',
            institutionName: `${city} Junior Science College (Synthetic)`,
            boardOrUniversity: 'Maharashtra State Board (HSC)',
            courseOrStream: 'PCM',
            score: `${(74 + (studentGlobalIdx % 20)).toFixed(1)}%`,
            startYear: batch.admissionYear - 2,
            endYear: batch.admissionYear,
          },
        )

        // Completed semester records only (never fabricate future semesters)
        let runningSum = 0
        for (let sem = 1; sem <= batch.completedSemesters; sem++) {
          const sgpa = Number((7.2 + ((studentGlobalIdx + sem * 3) % 24) * 0.1).toFixed(2))
          runningSum += sgpa
          studentSemesters.push({
            id: demoId('ssem', `${spid}:${sem}`),
            institutionId: instId,
            studentProfileId: spid,
            semesterNumber: sem,
            sgpa,
            cgpaAtSemester: Number((runningSum / sem).toFixed(2)),
            gradingScaleType: 'CGPA_10',
            gradingScaleMax: 10,
            backlogCount: 0,
          })
        }

        // Skills (3-5 per student)
        const skillCount = isRichStudent ? 6 : 3
        for (let sk = 0; sk < skillCount; sk++) {
          studentSkills.push({
            id: demoId('sskill', `${spid}:${sk}`),
            institutionId: instId,
            studentProfileId: spid,
            skillName: dc.skills[(studentGlobalIdx + sk) % dc.skills.length],
            proficiency: sk === 0 ? 'ADVANCED' : 'INTERMEDIATE',
          })
        }

        // Projects (for Sem 3+ or rich)
        if (batch.completedSemesters >= 2 || isRichStudent) {
          const proj = dc.projects[studentGlobalIdx % dc.projects.length]
          studentProjects.push({
            id: demoId('sproj', `${spid}:1`),
            institutionId: instId,
            studentProfileId: spid,
            title: proj.title,
            description: proj.summary,
            outcomes: `Completed ${proj.tech.join(', ')} prototype (Synthetic).`,
            startDate: new Date(`${Math.min(2026, batch.admissionYear + 1)}-01-15T00:00:00.000Z`),
            endDate: new Date(`${Math.min(2026, batch.admissionYear + 1)}-04-30T00:00:00.000Z`),
          })
        }

        // Certifications
        if (studentGlobalIdx % 2 === 0 || isRichStudent) {
          const cert = dc.certifications[studentGlobalIdx % dc.certifications.length]
          const certId = demoId('scert', `${spid}:1`)
          certIdByProfileId.set(spid, certId)
          const vStatus = studentGlobalIdx % 10 === 0 ? 'PENDING' : 'VERIFIED'
          const deptRevId = deptReviewerByCode.get(deptCode) ?? adminUserId
          studentCerts.push({
            id: certId,
            institutionId: instId,
            studentProfileId: spid,
            departmentId: deptId,
            courseId,
            name: cert.name,
            issuer: cert.issuer,
            credentialId: `DEMO-CERT-${deptCode}-${studentGlobalIdx}`,
            issuedAt: clampDateToRef(new Date(`${Math.min(2026, batch.admissionYear + 1)}-09-15T00:00:00.000Z`), refDate),
            verificationStatus: vStatus,
            verifiedByUserId: vStatus === 'VERIFIED' ? deptRevId : null,
            verifiedAt: vStatus === 'VERIFIED' ? refDate : null,
          })
        }

        // Internships & Placements for 3rd/4th year
        if (batch.admissionYear <= 2024 && (studentGlobalIdx % 3 === 0 || isRichStudent)) {
          const intern = dc.internships[studentGlobalIdx % dc.internships.length]
          const deptRevId = deptReviewerByCode.get(deptCode) ?? adminUserId
          studentInternships.push({
            id: demoId('sint', `${spid}:1`),
            institutionId: instId,
            studentProfileId: spid,
            departmentId: deptId,
            courseId,
            organization: intern.company,
            companyLocation: intern.location,
            role: intern.role,
            startDate: new Date('2026-05-15T00:00:00.000Z'),
            endDate: new Date('2026-07-15T00:00:00.000Z'),
            stipendAmount: 'INR 15,000/mo (Synthetic)',
            offerType: isRichStudent ? 'PPO_OFFERED' : 'NONE',
            verificationStatus: 'VERIFIED',
            verifiedByUserId: deptRevId,
            verifiedAt: refDate,
          })
        }

        if (batch.admissionYear === 2023 && (studentGlobalIdx % 4 === 0 || isRichStudent)) {
          const intern = dc.internships[studentGlobalIdx % dc.internships.length]
          studentPlacements.push({
            id: demoId('splace', `${spid}:1`),
            institutionId: instId,
            studentProfileId: spid,
            departmentId: deptId,
            courseId,
            companyName: intern.company,
            role: 'Graduate Engineer Trainee (Synthetic)',
            packageCtc: isRichStudent ? '7.5 LPA (Synthetic)' : '5.2 LPA (Synthetic)',
            offerType: 'FULL_TIME',
            offeredAt: new Date('2026-10-10T00:00:00.000Z'),
            status: 'ACCEPTED',
            verificationStatus: 'VERIFIED',
            verifiedByUserId: adminUserId,
            verifiedAt: refDate,
          })
        }

        if (isRichStudent) {
          studentPapers.push({
            id: demoId('spaper', `${spid}:1`),
            institutionId: instId,
            studentProfileId: spid,
            title: dc.publications[0].title,
            publication: dc.publications[0].venue,
            doi: 'DEMO-DOI-10.9999/dypsem.stu.cse.1',
            publishedAt: new Date('2026-04-12T00:00:00.000Z'),
            verificationStatus: 'VERIFIED',
            verifiedByUserId: adminUserId,
            verifiedAt: refDate,
          })
          studentPatents.push({
            id: demoId('spat', `${spid}:1`),
            institutionId: instId,
            studentProfileId: spid,
            title: dc.patents[0].title,
            patentNumber: 'DEMO-IN-2026-STU-001',
            status: 'PUBLISHED',
            filedAt: new Date('2026-06-05T00:00:00.000Z'),
            verificationStatus: 'VERIFIED',
            verifiedByUserId: adminUserId,
            verifiedAt: refDate,
          })
        }
      }
    }
  }

  await chunkInsert(studentUsers, (b) => prisma.user.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentProfiles, (b) => prisma.studentProfile.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentEdus, (b) => prisma.studentEducation.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentSemesters, (b) => prisma.studentSemesterRecord.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentSkills, (b) => prisma.studentSkill.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentProjects, (b) => prisma.studentProject.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentCerts, (b) => prisma.studentCertification.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentInternships, (b) => prisma.studentInternship.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentPlacements, (b) => prisma.studentPlacementOffer.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentPapers, (b) => prisma.studentResearchPaper.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(studentPatents, (b) => prisma.studentPatent.createMany({ data: b as never, skipDuplicates: true }))

  // 9. Events (80) & Participations (2,400 -> 30 per event) + Synced Achievements
  const eventsData: Array<Record<string, unknown>> = []
  const participationsData: Array<Record<string, unknown>> = []
  const eventIds: string[] = []
  const allDeptCodes: Array<'CSE' | 'DSE' | 'ETC' | 'EE'> = ['CSE', 'DSE', 'ETC', 'EE']

  for (let evIdx = 0; evIdx < config.eventsTarget; evIdx++) {
    const deptSpec = config.departments[evIdx % config.departments.length]
    const deptId = deptMap.get(deptSpec.code)!
    const dc = DEPT_CONTENT[deptSpec.code]
    const evTemplate = dc.eventTitles[evIdx % dc.eventTitles.length]
    const ayIdx = evIdx % config.academicYears.length
    const ayYear = 2023 + ayIdx
    // AUD-03: All events strictly inside configured academic years (>= 2023-07-01 and <= 2026-11-25)
    const month = ayYear === 2023 ? 7 + (evIdx % 4) : (evIdx * 2) % 11
    const startDt = clampDateToRef(new Date(Date.UTC(ayYear, month, 10, 4, 0, 0)), new Date('2026-11-25T00:00:00.000Z'))
    const endDt = new Date(startDt.getTime() + 8 * 3600 * 1000)

    const evId = demoId('event', `${instId}:${evIdx}`)
    eventIds.push(evId)
    const deptFac = facultyByDept.get(deptSpec.code) ?? [adminUserId]

    eventsData.push({
      id: evId,
      institutionId: instId,
      departmentId: deptId,
      title: `${evTemplate.title} — Edition ${Math.floor(evIdx / 5) + 1}`,
      description: `Synthetic institutional event at ${config.institution.name} (${config.demoBannerText}).`,
      type: evTemplate.category,
      categoryCode: evTemplate.category,
      subcategory: evTemplate.subcategory,
      status: 'COMPLETED',
      coordinatorUserId: deptFac[0],
      venue: `${deptSpec.code} Auditorium, ${config.institution.name}`,
      mode: evIdx % 4 === 0 ? 'ONLINE' : 'OFFLINE',
      level: evIdx % 5 === 0 ? 'STATE' : 'INSTITUTION',
      startsAt: startDt,
      endsAt: endDt,
      capacity: 120,
      completedAt: endDt,
    })

    // 30 participations per event = 2,400 total; AUD-03: only students already admitted by event date
    const poolDept = deptSpec.code === 'GE' ? allDeptCodes[evIdx % 4] : deptSpec.code
    const eligibleDeptStudents = studentsByDept.get(poolDept)!.filter(
      (s) => s.admissionYear < startDt.getUTCFullYear() || (s.admissionYear === startDt.getUTCFullYear() && startDt.getUTCMonth() >= 6),
    )
    const deptRevId = deptReviewerByCode.get(poolDept) ?? adminUserId
    for (let p = 0; p < 30; p++) {
      const stu = eligibleDeptStudents[(evIdx * 17 + p * 7) % eligibleDeptStudents.length]
      const isWinner = p < 3
      const achId = demoId('ach', `${instId}:ev:${evIdx}:stu:${stu.profileId}`)
      const vStatus = (evIdx + p) % 15 === 0 ? 'PENDING' : (evIdx + p) % 29 === 0 ? 'REJECTED' : 'VERIFIED'

      participationsData.push({
        id: demoId('ep', `${evId}:${stu.userId}`),
        institutionId: instId,
        eventId: evId,
        userId: stu.userId,
        role: isWinner ? 'WINNER' : 'PARTICIPANT',
        registrationStatus: 'CONFIRMED',
        attendanceStatus: 'PRESENT',
        position: isWinner ? `${p + 1}${p === 0 ? 'st' : p === 1 ? 'nd' : 'rd'} Place` : null,
        syncedAchievementId: achId,
        confirmedAt: endDt,
        confirmedByUserId: deptFac[0],
      })

      achievements.push({
        id: achId,
        institutionId: instId,
        studentProfileId: stu.profileId,
        departmentId: stu.deptId,
        courseId: stu.courseId,
        title: `${evTemplate.title} (${isWinner ? 'Winner' : 'Participant'})`,
        category: mapCategoryCodeToLegacy(evTemplate.category),
        categoryCode: evTemplate.category,
        subcategory: evTemplate.subcategory,
        status: isWinner ? 'WINNER' : 'PARTICIPATION',
        participationLevel: evIdx % 5 === 0 ? 'STATE' : 'INSTITUTION',
        result: isWinner ? `Rank ${p + 1}` : 'Completed',
        organizer: config.institution.name,
        verificationStatus: vStatus,
        verifiedByUserId: vStatus === 'VERIFIED' ? deptRevId : null,
        verifiedAt: vStatus === 'VERIFIED' ? refDate : null,
        rejectionReason: vStatus === 'REJECTED' ? 'Synthetic test rejection: attach certificate copy.' : null,
        awardedAt: endDt,
        sourceEventId: evId,
      })

      if (p === 0 && evIdx < 40) {
        auditLogs.push({
          id: demoId('vlog', `${achId}:${vStatus}`),
          institutionId: instId,
          itemType: 'ACHIEVEMENT',
          itemId: achId,
          action: vStatus === 'PENDING' ? 'SUBMITTED' : vStatus,
          actorUserId: vStatus === 'PENDING' ? stu.userId : deptRevId,
          comment: `Synthetic audit entry (${vStatus})`,
        })
      }
      if (vStatus === 'PENDING' && verificationAssignments.length < 30) {
        verificationAssignments.push({
          id: demoId('vassign', achId),
          institutionId: instId,
          itemType: 'ACHIEVEMENT',
          itemId: achId,
          assignedToUserId: deptRevId,
          assignedByUserId: adminUserId,
        })
      }
    }
  }

  // Ensure richStudent has both HACKATHON and TECHNICAL verified achievements for filter/resume tests
  const richStuInfo = studentsByDept.get('CSE')![0]
  achievements.push({
    id: demoId('ach', `${instId}:rich:hackathon`),
    institutionId: instId,
    studentProfileId: richStuInfo.profileId,
    departmentId: richStuInfo.deptId,
    courseId: richStuInfo.courseId,
    title: 'Smart India Hackathon Regional Finalist (Synthetic)',
    category: 'TECHNICAL',
    categoryCode: 'HACKATHON',
    subcategory: 'Smart India Hackathon',
    status: 'WINNER',
    participationLevel: 'NATIONAL',
    result: '1st Place — Regional Round',
    organizer: 'Western Engineering Hackathon Cell (Synthetic)',
    verificationStatus: 'VERIFIED',
    verifiedByUserId: coordCseUserId,
    verifiedAt: refDate,
    awardedAt: new Date('2026-02-20T00:00:00.000Z'),
  })

  await chunkInsert(eventsData, (b) => prisma.event.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(achievements, (b) => prisma.achievement.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(participationsData, (b) => prisma.eventParticipation.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(auditLogs, (b) => prisma.verificationAuditLog.createMany({ data: b as never, skipDuplicates: true }))
  await chunkInsert(verificationAssignments, (b) => prisma.verificationAssignment.createMany({ data: b as never, skipDuplicates: true }))

  // 10. Synthetic Safe Documents (G02: omit live evidence binaries unconditionally in live mode)
  if (options?.injectFailureStage === 'after_users') {
    throw new Error('Injected seed failure at stage: after_users')
  }
  const documentIds: string[] = []
  const blobToken: string | undefined = undefined
  const allowSyntheticEvidenceWrite = !isLiveMode
  const sampleStudents = [
    ...studentsByDept.get('CSE')!.filter((s) => certIdByProfileId.has(s.profileId)).slice(0, 8),
    ...studentsByDept.get('DSE')!.filter((s) => certIdByProfileId.has(s.profileId)).slice(0, 4),
    ...studentsByDept.get('ETC')!.filter((s) => certIdByProfileId.has(s.profileId)).slice(0, 4),
    ...studentsByDept.get('EE')!.filter((s) => certIdByProfileId.has(s.profileId)).slice(0, 4),
  ]
  if (allowSyntheticEvidenceWrite) {
    for (let i = 0; i < sampleStudents.length; i++) {
      const s = sampleStudents[i]
      const docId = demoId('doc', `${instId}:stu:${s.userId}`)
      const pathname = `institutions/${instId}/users/${s.userId}/DEMO-DOC-${String(i + 1).padStart(3, '0')}.pdf`
      const fileInfo = await createRealSyntheticEvidenceFile(pathname, `${s.deptCode}-${i + 1}`, blobToken)
      documentIds.push(docId)
      documents.push({
        id: docId,
        institutionId: instId,
        ownerUserId: s.userId,
        pathname: fileInfo.pathname,
        originalFilename: `DEMO_NOT_OFFICIAL_EVIDENCE_${i + 1}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: fileInfo.sizeBytes,
        sha256: fileInfo.sha256,
        entityType: 'STUDENT_CERTIFICATION',
        entityId: certIdByProfileId.get(s.profileId)!,
        scanStatus: fileInfo.scanStatus,
        scannedAt: fileInfo.scannedAt,
      })
    }
    await prisma.document.createMany({ data: documents as never, skipDuplicates: true })
  }

  // 11. Data Collection Templates & Requests
  const tplId = demoId('dctpl', `${instId}:1`)
  if (isLiveMode) {
    await prisma.dataCollectionTemplate.create({
      data: {
        id: tplId,
        institutionId: instId,
        name: 'NAAC SSR Evidence Collection (Synthetic)',
        title: 'Upload Verified Semester & Internship Evidence',
        description: `${config.evidenceWatermarkText} — Synthetic data collection request.`,
        targetType: 'DOCUMENT',
        requireEvidence: true,
        defaultDueDays: 14,
        createdByUserId: adminUserId,
      },
    })
  } else {
    await prisma.dataCollectionTemplate.upsert({
      where: { institutionId_id: { institutionId: instId, id: tplId } },
      update: {},
      create: {
        id: tplId,
        institutionId: instId,
        name: 'NAAC SSR Evidence Collection (Synthetic)',
        title: 'Upload Verified Semester & Internship Evidence',
        description: `${config.evidenceWatermarkText} — Synthetic data collection request.`,
        targetType: 'DOCUMENT',
        requireEvidence: true,
        defaultDueDays: 14,
        createdByUserId: adminUserId,
      },
    })
  }

  const dataRequestIds: string[] = []
  const dataRequests = sampleStudents.slice(0, 10).map((s, idx) => {
    const id = demoId('dcreq', `${instId}:${idx}`)
    dataRequestIds.push(id)
    return {
      id,
      institutionId: instId,
      title: 'AY 2026-27 Academic & Activity Verification (Synthetic)',
      description: config.evidenceWatermarkText,
      targetType: 'DOCUMENT',
      targetUserId: s.userId,
      departmentId: s.deptId,
      dueDate: new Date('2026-12-20T00:00:00.000Z'),
      status: idx < 4 ? 'SUBMITTED' : idx < 7 ? 'APPROVED' : 'PENDING',
      requireEvidence: true,
      createdByUserId: adminUserId,
    }
  })
  await prisma.dataCollectionRequest.createMany({ data: dataRequests, skipDuplicates: true })

  // 12. Inspection Collections & Export/Import Jobs
  const inspectionIds = [
    demoId('insp', `${instId}:naac`),
    demoId('insp', `${instId}:nba`),
  ]
  await prisma.inspectionCollection.createMany({
    data: [
      {
        id: inspectionIds[0],
        institutionId: instId,
        framework: 'NAAC',
        title: 'DYPSEM Kolhapur NAAC Cycle Demo Package (Synthetic)',
        description: config.demoBannerText,
        academicYearIds: [academicYearMap.get('2025-26')!, academicYearMap.get('2026-27')!],
        departmentIds: [deptMap.get('CSE')!, deptMap.get('DSE')!],
        reportIds: ['naac-c5-student-achievements', 'naac-c3-faculty-research'],
        documentIds: documentIds.slice(0, 5),
        status: 'READY',
        createdByUserId: adminUserId,
      },
      {
        id: inspectionIds[1],
        institutionId: instId,
        framework: 'NBA',
        title: 'CSE & ETC Outcome Evidence Bundle (Synthetic)',
        description: config.demoBannerText,
        academicYearIds: [academicYearMap.get('2026-27')!],
        departmentIds: [deptMap.get('CSE')!, deptMap.get('ETC')!],
        reportIds: ['nba-student-placements'],
        documentIds: documentIds.slice(5, 10),
        status: 'DRAFT',
        createdByUserId: coordCseUserId,
      },
    ],
    skipDuplicates: true,
  })

  const exportJobIds = [demoId('expjob', `${instId}:1`)]
  await prisma.exportJob.createMany({
    data: [
      {
        id: exportJobIds[0],
        institutionId: instId,
        requestedByUserId: adminUserId,
        jobType: 'INSPECTION_PACKAGE',
        collectionId: inspectionIds[0],
        specificationJson: { framework: 'NAAC', syntheticDemo: true, syntheticFixtureOnly: true },
        status: 'COMPLETED',
        totalItems: 5,
        processedItems: 5,
        includedFiles: 5,
        outputSizeBytes: 12288,
        outputFilename: 'DEMO_NAAC_PACKAGE.zip',
        completedAt: refDate,
      },
    ],
    skipDuplicates: true,
  })

  const importJobIds = [demoId('impjob', `${instId}:1`)]
  await prisma.importJob.createMany({
    data: [
      {
        id: importJobIds[0],
        institutionId: instId,
        requestedByUserId: adminUserId,
        importType: 'STUDENT_PROFILES',
        fileName: 'DEMO_DYPSEM_COHORT_2026.csv',
        fileFormat: 'CSV',
        summaryJson: { syntheticFixtureOnly: true },
        status: 'COMPLETED',
        totalRows: 300,
        validRows: 300,
        processedRows: 300,
        createdCount: 300,
        completedAt: refDate,
      },
    ],
    skipDuplicates: true,
  })

  // 13. Control Institution for cross-tenant isolation tests (local-only by default; R03)
  const ctrlId = config.controlInstitution.id
  const ctrlAdminId = demoId('user', `${ctrlId}:admin`)
  const ctrlStuId = demoId('user', `${ctrlId}:stu1`)
  const ctrlStuProfId = demoId('sprof', `${ctrlId}:stu1`)
  if (includeControlTenant) {
    await prisma.institution.upsert({
      where: { id: ctrlId },
      update: {},
      create: { id: ctrlId, name: config.controlInstitution.name, slug: config.controlInstitution.slug },
    })
    await prisma.permission.createMany({
      data: ['institution:read', 'student_profile:read_own', 'achievement:read_own'].map((key) => ({
        id: demoId('perm', `${ctrlId}:${key}`),
        institutionId: ctrlId,
        key,
        description: `Control perm ${key}`,
      })),
      skipDuplicates: true,
    })
    const ctrlRoleAdmin = await prisma.role.upsert({
      where: { institutionId_key: { institutionId: ctrlId, key: 'INSTITUTION_ADMIN' } },
      update: {},
      create: { id: demoId('role', `${ctrlId}:INSTITUTION_ADMIN`), institutionId: ctrlId, key: 'INSTITUTION_ADMIN', name: 'Institution Admin' },
    })
    const ctrlRoleStu = await prisma.role.upsert({
      where: { institutionId_key: { institutionId: ctrlId, key: 'STUDENT' } },
      update: {},
      create: { id: demoId('role', `${ctrlId}:STUDENT`), institutionId: ctrlId, key: 'STUDENT', name: 'Student' },
    })
    const ctrlDept = await prisma.department.upsert({
      where: { institutionId_code: { institutionId: ctrlId, code: 'CSE' } },
      update: {},
      create: { id: demoId('dept', `${ctrlId}:CSE`), institutionId: ctrlId, code: 'CSE', name: 'Computer Engineering (Control)' },
    })
    await prisma.user.createMany({
      data: [
        {
          id: ctrlAdminId,
          institutionId: ctrlId,
          roleId: ctrlRoleAdmin.id,
          email: `admin@${config.controlInstitution.emailDomain}`,
          passwordHash: await hashForAllowlisted(`admin@${config.controlInstitution.emailDomain}`),
          firstName: 'Control',
          lastName: 'Admin',
          isActive: true,
          mustChangePassword: false,
        },
        {
          id: ctrlStuId,
          institutionId: ctrlId,
          roleId: ctrlRoleStu.id,
          email: `student@${config.controlInstitution.emailDomain}`,
          passwordHash: await hashForAllowlisted(`student@${config.controlInstitution.emailDomain}`),
          firstName: 'Control',
          lastName: 'Student',
          isActive: true,
          mustChangePassword: false,
        },
      ],
      skipDuplicates: true,
    })
    userIds.push(ctrlAdminId, ctrlStuId)
    await prisma.studentProfile.createMany({
      data: [
        {
          id: ctrlStuProfId,
          institutionId: ctrlId,
          userId: ctrlStuId,
          enrollmentNumber: 'CTRL-2026-001',
          departmentId: ctrlDept.id,
          admissionYear: 2026,
          currentSemester: 1,
          batchLabel: '2026-30',
        },
      ],
      skipDuplicates: true,
    })
    if (allowSyntheticEvidenceWrite) {
      const ctrlDocId = demoId('doc', `${ctrlId}:stu1`)
      const ctrlDocPath = `institutions/${ctrlId}/users/${ctrlStuId}/CTRL-DOC-001.pdf`
      const ctrlDocInfo = await createRealSyntheticEvidenceFile(ctrlDocPath, 'CTRL-001', blobToken)
      documentIds.push(ctrlDocId)
      await prisma.document.createMany({
        data: [
          {
            id: ctrlDocId,
            institutionId: ctrlId,
            ownerUserId: ctrlStuId,
            pathname: ctrlDocInfo.pathname,
            originalFilename: 'CTRL_EVIDENCE.pdf',
            mimeType: 'application/pdf',
            sizeBytes: ctrlDocInfo.sizeBytes,
            sha256: ctrlDocInfo.sha256,
            scanStatus: ctrlDocInfo.scanStatus,
            scannedAt: ctrlDocInfo.scannedAt,
          },
        ],
        skipDuplicates: true,
      })
    }
  }

  // R01: Scope allowlisted password reconciliation strictly to manifest-owned user IDs (never broad email/institution sweeps)
  for (const allowedEmail of config.allowlistedEmails) {
    if (!includeControlTenant && allowedEmail.endsWith(`@${config.controlInstitution.emailDomain}`)) continue
    const h = await hashForAllowlisted(allowedEmail)
    if (h) {
      await prisma.user.updateMany({
        where: { id: { in: userIds }, email: allowedEmail },
        data: { isActive: true, passwordHash: h },
      })
    }
  }

  const nowIso = new Date().toISOString()
  const manifest: DemoSeedManifest = {
    seedVersion: config.seedVersion,
    generatedAt: nowIso,
    baselineTimestamp: existingManifest?.baselineTimestamp ?? existingManifest?.generatedAt ?? nowIso,
    ...(options?.targetFingerprint ? { targetFingerprint: options.targetFingerprint } : existingManifest?.targetFingerprint ? { targetFingerprint: existingManifest.targetFingerprint } : {}),
    ...(options?.targetHost ? { targetHost: options.targetHost } : existingManifest?.targetHost ? { targetHost: existingManifest.targetHost } : {}),
    ...(options?.targetDatabase ? { targetDatabase: options.targetDatabase } : existingManifest?.targetDatabase ? { targetDatabase: existingManifest.targetDatabase } : {}),
    referenceDate: config.referenceDate,
    institutionId: instId,
    controlInstitutionId: ctrlId,
    counts: {
      departments: config.departments.length,
      courses: 4,
      academicYears: config.academicYears.length,
      batches: config.batches.length,
      users: userIds.length,
      students: studentProfiles.length,
      faculty: facultyProfiles.length,
      events: eventsData.length,
      participations: participationsData.length,
      achievements: achievements.length,
      documents: documentIds.length,
      verifications: auditLogs.length,
      dataRequests: dataRequests.length,
      inspections: inspectionIds.length,
      exportJobs: exportJobIds.length,
      importJobs: importJobIds.length,
    },
    ids: {
      institutionIds: includeControlTenant ? [instId, ctrlId] : [instId],
      userIds,
      eventIds,
      documentIds,
      inspectionIds,
      dataRequestIds,
      exportJobIds,
      importJobIds,
    },
    credentials: [
      { role: 'INSTITUTION_ADMIN', email: `admin@${config.institution.emailDomain}`, userId: adminUserId, note: 'DYPSEM Kolhapur Admin' },
      { role: 'DEPARTMENT_COORDINATOR', email: `coordinator.cse@${config.institution.emailDomain}`, userId: coordCseUserId, note: 'CSE Coordinator' },
      { role: 'FACULTY', email: `faculty.cse.rich@${config.institution.emailDomain}`, userId: richFacultyUserId, note: 'Rich CSE Faculty CV' },
      { role: 'STUDENT', email: `student.cse.rich@${config.institution.emailDomain}`, userId: richStudentUserId, note: 'Rich 4th-year CSE Student Resume' },
      { role: 'STUDENT', email: `student.cse.empty@${config.institution.emailDomain}`, userId: emptyStudentUserId, note: 'Empty 1st-year CSE Student Profile' },
      ...(includeControlTenant
        ? [
            { role: 'CONTROL_ADMIN', email: `admin@${config.controlInstitution.emailDomain}`, userId: ctrlAdminId, note: 'Cross-tenant control admin' },
            { role: 'CONTROL_STUDENT', email: `student@${config.controlInstitution.emailDomain}`, userId: ctrlStuId, note: 'Cross-tenant control student' },
          ]
        : []),
    ],
  }

  if (options?.injectFailureStage === 'before_commit') {
    throw new Error('Injected seed failure at stage: before_commit')
  }
  return manifest
  }

  let manifest: DemoSeedManifest
  if (isLiveMode) {
    manifest = await rootPrisma.$transaction(
      async (tx) => {
        const txPrisma = tx as unknown as PrismaClient
        if (typeof txPrisma.$queryRawUnsafe === 'function') {
          const lockRows = (await txPrisma.$queryRawUnsafe(
            `SELECT pg_try_advisory_xact_lock(hashtext('dypsem_demo_seed_' || $1)) AS acquired`,
            instId,
          )) as Array<{ acquired: boolean }>
          if (!lockRows[0]?.acquired) {
            throw new Error(
              'Concurrent live seed detected: another seed process holds the transaction advisory lock for this institution.',
            )
          }
        }
        await checkFreshInstitutionCollisions(txPrisma)
        const seededManifest = await runSeedBody(txPrisma)
        const validation = await validateDypsemDataset(txPrisma, config)
        if (!validation.ok) {
          throw new Error(`Pre-commit dataset validation failed: ${validation.errors.join('; ')}`)
        }
        return seededManifest
      },
      { timeout: 120000 },
    )
  } else {
    manifest = await runSeedBody(rootPrisma)
  }

  writeManifest(manifest, manifestPath)

  return { manifest, durationMs: Date.now() - startedAt }
}
