import 'server-only'
import { prisma } from '@/lib/server/db'
import type { UIComponent } from '@/lib/assistant/types'
import type { TrustedAssistantPrincipalPayload } from '@/lib/server/assistant-gateway'

export const REAL_READ_ONLY_TOOLS = new Set([
  'get_my_profile',
  'get_my_achievements',
  'get_my_certifications',
  'get_my_pending_submissions',
  'get_faculty_publications',
  'get_pending_verifications',
  'get_department_statistics',
  'get_achievement_statistics',
  'get_event_participation',
])

const MAX_ROWS = 25

/**
 * Safety rail for Sprint 9.8: real_local mode ONLY executes against localhost/127.0.0.1 PostgreSQL.
 * Fails closed if the configured DB URL targets any remote/production host.
 */
export function isIsolatedLocalDatabase(dbUrlOverride?: string): boolean {
  const raw = (dbUrlOverride ?? process.env.DATABASE_URL ?? process.env.POSTGRES_PRISMA_URL ?? '').trim()
  if (!raw) return false
  try {
    const parsed = new URL(raw)
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'
  } catch {
    return false
  }
}

export function isRealLocalModeEnabled(): boolean {
  return process.env.ATTAINLY_ASSISTANT_DATA_MODE === 'real_local'
}

export interface RealToolExecutionResult {
  handled: boolean
  message: string
  components: UIComponent[]
  denied?: boolean
  source: 'local_postgresql' | 'none'
  rowCount: number
}

function fmtDate(d: Date | null | undefined): string {
  return d ? d.toISOString().slice(0, 10) : '—'
}

/**
 * Executes an authorized read-only assistant tool strictly inside the trusted
 * Next.js server lifecycle using existing Prisma models scoped to the verified
 * institution, user ownership, and department scope. Zero mutations, zero raw SQL.
 */
export async function executeReadOnlyAssistantTool(
  toolName: string,
  principal: TrustedAssistantPrincipalPayload,
  rawArgs: Record<string, unknown>,
): Promise<RealToolExecutionResult> {
  if (!REAL_READ_ONLY_TOOLS.has(toolName)) {
    return { handled: false, message: '', components: [], source: 'none', rowCount: 0 }
  }
  if (!isIsolatedLocalDatabase()) {
    return {
      handled: true,
      denied: true,
      message: 'Real assistant data access is disabled because this environment is not connected to the isolated local database.',
      components: [
        {
          type: 'error',
          code: 'NON_LOCAL_DB_BLOCKED',
          message: 'Real institutional queries are restricted to the isolated local database.',
        },
      ],
      source: 'none',
      rowCount: 0,
    }
  }

  const instId = principal.institution_id
  const userId = principal.user_id
  const role = principal.role_key

  // Role & fail-closed department scope enforcement independent of the LLM
  if (
    (toolName === 'get_my_achievements') &&
    role !== 'STUDENT'
  ) {
    return {
      handled: true,
      denied: true,
      message: 'This query is only available for student accounts.',
      components: [{ type: 'error', code: 'ROLE_DENIED', message: 'Not authorized for this role.' }],
      source: 'none',
      rowCount: 0,
    }
  }

  if (
    (toolName === 'get_department_statistics' ||
      toolName === 'get_achievement_statistics' ||
      toolName === 'get_event_participation') &&
    role !== 'COORDINATOR' &&
    role !== 'INSTITUTION_ADMIN'
  ) {
    return {
      handled: true,
      denied: true,
      message: 'You do not have permission to view institutional or departmental analytics.',
      components: [{ type: 'error', code: 'PERMISSION_DENIED', message: 'Insufficient permissions.' }],
      source: 'none',
      rowCount: 0,
    }
  }

  if (
    toolName === 'get_pending_verifications' &&
    role !== 'FACULTY' &&
    role !== 'COORDINATOR' &&
    role !== 'INSTITUTION_ADMIN'
  ) {
    return {
      handled: true,
      denied: true,
      message: 'You do not have permission to view the verification queue.',
      components: [{ type: 'error', code: 'PERMISSION_DENIED', message: 'Insufficient permissions.' }],
      source: 'none',
      rowCount: 0,
    }
  }

  // Coordinator fail-closed department scope
  const coordDeptIds =
    role === 'COORDINATOR' ? (principal.authorized_departments ?? []).filter(Boolean) : null
  if (role === 'COORDINATOR' && (!coordDeptIds || coordDeptIds.length === 0) && toolName !== 'get_my_profile') {
    return {
      handled: true,
      denied: true,
      message: 'Your coordinator account has no assigned department scope.',
      components: [{ type: 'error', code: 'MISSING_DEPT_SCOPE', message: 'No department assigned.' }],
      source: 'none',
      rowCount: 0,
    }
  }

  const deptFilter = coordDeptIds && coordDeptIds.length > 0 ? { in: coordDeptIds } : undefined

  // 1. Personal profile & counts
  if (toolName === 'get_my_profile') {
    if (role === 'STUDENT') {
      const profile = await prisma.studentProfile.findFirst({
        where: { institutionId: instId, userId },
        select: { id: true, _count: { select: { achievements: true, certifications: true, projects: true, internships: true } } },
      })
      if (!profile) {
        return {
          handled: true,
          message: 'No student profile found for your account.',
          components: [{ type: 'empty_state', title: 'No profile found', description: 'Complete your student profile to view stats.' }],
          source: 'local_postgresql',
          rowCount: 0,
        }
      }
      return {
        handled: true,
        message: 'Here is your personal academic summary.',
        components: [
          {
            type: 'kpi_summary',
            title: 'My Profile Summary',
            items: [
              { label: 'Achievements', value: profile._count.achievements },
              { label: 'Certifications', value: profile._count.certifications },
              { label: 'Projects', value: profile._count.projects },
              { label: 'Internships', value: profile._count.internships },
            ],
          },
          { type: 'navigation_action', label: 'Open My Achievements', route: '/student/achievements' },
        ],
        source: 'local_postgresql',
        rowCount: 1,
      }
    }
    const user = await prisma.user.findFirst({
      where: { institutionId: instId, id: userId },
      select: { firstName: true, lastName: true, isActive: true },
    })
    return {
      handled: true,
      message: user ? `Profile summary for ${user.firstName} ${user.lastName}.` : 'Profile loaded.',
      components: [
        {
          type: 'kpi_summary',
          title: 'My Profile',
          items: [
            { label: 'Role', value: role },
            { label: 'Status', value: user?.isActive ? 'Active' : 'Inactive' },
          ],
        },
      ],
      source: 'local_postgresql',
      rowCount: user ? 1 : 0,
    }
  }

  // 2. Student own achievements
  if (toolName === 'get_my_achievements') {
    const profile = await prisma.studentProfile.findFirst({
      where: { institutionId: instId, userId },
      select: { id: true },
    })
    if (!profile) {
      return {
        handled: true,
        message: 'No student profile found.',
        components: [{ type: 'empty_state', title: 'No achievements yet', description: 'No student profile is linked to this account.' }],
        source: 'local_postgresql',
        rowCount: 0,
      }
    }
    const statusArg = typeof rawArgs.status === 'string' ? rawArgs.status.toUpperCase() : undefined
    const verFilter = statusArg && ['PENDING', 'VERIFIED', 'REJECTED'].includes(statusArg) ? (statusArg as 'PENDING' | 'VERIFIED' | 'REJECTED') : undefined
    const rows = await prisma.achievement.findMany({
      where: {
        institutionId: instId,
        studentProfileId: profile.id,
        ...(verFilter ? { verificationStatus: verFilter } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_ROWS,
      select: { title: true, category: true, subcategory: true, status: true, verificationStatus: true, awardedAt: true },
    })
    if (rows.length === 0) {
      return {
        handled: true,
        message: 'No matching achievements were found in your profile.',
        components: [{ type: 'empty_state', title: 'No achievements found', description: 'Upload an achievement to see it here.' }],
        source: 'local_postgresql',
        rowCount: 0,
      }
    }
    return {
      handled: true,
      message: `Found ${rows.length} achievement record(s) in your profile.`,
      components: [
        {
          type: 'data_table',
          title: 'My Achievements',
          columns: ['title', 'category', 'status', 'verification', 'date'],
          rows: rows.map((r) => ({
            title: r.title,
            category: r.subcategory || r.category,
            status: r.status,
            verification: r.verificationStatus,
            date: fmtDate(r.awardedAt),
          })),
          synthetic: false,
        },
        { type: 'navigation_action', label: 'Open My Achievements', route: '/student/achievements' },
      ],
      source: 'local_postgresql',
      rowCount: rows.length,
    }
  }

  // 3. Student / Faculty own certifications
  if (toolName === 'get_my_certifications') {
    const search = typeof rawArgs.search === 'string' ? rawArgs.search.trim().toLowerCase() : ''
    const statusArg = typeof rawArgs.status === 'string' ? rawArgs.status.toUpperCase() : undefined
    const verFilter =
      statusArg && ['PENDING', 'VERIFIED', 'REJECTED'].includes(statusArg)
        ? (statusArg as 'PENDING' | 'VERIFIED' | 'REJECTED')
        : undefined
    if (role === 'FACULTY') {
      const fp = await prisma.facultyProfile.findFirst({ where: { institutionId: instId, userId }, select: { id: true } })
      const rows = fp
        ? await prisma.facultyCertification.findMany({
            where: {
              institutionId: instId,
              facultyProfileId: fp.id,
              ...(verFilter ? { verificationStatus: verFilter } : {}),
            },
            orderBy: { createdAt: 'desc' },
            take: MAX_ROWS,
            select: { name: true, issuer: true, verificationStatus: true, issuedAt: true },
          })
        : []
      const filtered = search
        ? rows.filter((r) => r.name.toLowerCase().includes(search) || (r.issuer ?? '').toLowerCase().includes(search))
        : rows
      return {
        handled: true,
        message: `Found ${filtered.length} certification(s) in your faculty portfolio.`,
        components: filtered.length
          ? [
              {
                type: 'data_table',
                title: 'My Certifications',
                columns: ['name', 'issuer', 'verification', 'issued'],
                rows: filtered.map((r) => ({
                  name: r.name,
                  issuer: r.issuer ?? '—',
                  verification: r.verificationStatus,
                  issued: fmtDate(r.issuedAt),
                })),
                synthetic: false,
              },
            ]
          : [{ type: 'empty_state', title: 'No certifications found', description: 'No matching faculty certifications exist.' }],
        source: 'local_postgresql',
        rowCount: filtered.length,
      }
    }

    const sp = await prisma.studentProfile.findFirst({ where: { institutionId: instId, userId }, select: { id: true } })
    const rows = sp
      ? await prisma.studentCertification.findMany({
          where: {
            institutionId: instId,
            studentProfileId: sp.id,
            ...(verFilter ? { verificationStatus: verFilter } : {}),
          },
          orderBy: { createdAt: 'desc' },
          take: MAX_ROWS,
          select: { name: true, issuer: true, verificationStatus: true, issuedAt: true, skillsEarned: true },
        })
      : []
    const filtered = search
      ? rows.filter(
          (r) =>
            r.name.toLowerCase().includes(search) ||
            (r.issuer ?? '').toLowerCase().includes(search) ||
            r.skillsEarned.some((s) => s.toLowerCase().includes(search)),
        )
      : rows
    return {
      handled: true,
      message: `Found ${filtered.length} certification(s) in your profile.`,
      components: filtered.length
        ? [
            {
              type: 'data_table',
              title: 'My Certifications',
              columns: ['name', 'issuer', 'verification', 'issued'],
              rows: filtered.map((r) => ({
                name: r.name,
                issuer: r.issuer ?? '—',
                verification: r.verificationStatus,
                issued: fmtDate(r.issuedAt),
              })),
              synthetic: false,
            },
            { type: 'navigation_action', label: 'Open Certifications', route: '/student/certifications' },
          ]
        : [{ type: 'empty_state', title: 'No certifications found', description: 'No matching certifications were found.' }],
      source: 'local_postgresql',
      rowCount: filtered.length,
    }
  }

  // 4. Student own pending submissions
  if (toolName === 'get_my_pending_submissions') {
    const sp = await prisma.studentProfile.findFirst({ where: { institutionId: instId, userId }, select: { id: true } })
    if (!sp) {
      return {
        handled: true,
        message: 'No pending submissions found.',
        components: [{ type: 'empty_state', title: 'All caught up', description: 'No pending submissions.' }],
        source: 'local_postgresql',
        rowCount: 0,
      }
    }
    const [ach, certs] = await Promise.all([
      prisma.achievement.findMany({
        where: { institutionId: instId, studentProfileId: sp.id, verificationStatus: 'PENDING' },
        take: 15,
        select: { id: true, title: true, verificationStatus: true },
      }),
      prisma.studentCertification.findMany({
        where: { institutionId: instId, studentProfileId: sp.id, verificationStatus: 'PENDING' },
        take: 15,
        select: { id: true, name: true, verificationStatus: true },
      }),
    ])
    const items = [
      ...ach.map((a) => ({ id: a.id, title: a.title, status: a.verificationStatus })),
      ...certs.map((c) => ({ id: c.id, title: c.name, status: c.verificationStatus })),
    ]
    return {
      handled: true,
      message: `You have ${items.length} pending submission(s).`,
      components: items.length
        ? [{ type: 'evidence_list', title: 'Pending Submissions', items, synthetic: false }]
        : [{ type: 'empty_state', title: 'No pending submissions', description: 'Everything is verified or not yet submitted.' }],
      source: 'local_postgresql',
      rowCount: items.length,
    }
  }

  // 5. Faculty own publications
  if (toolName === 'get_faculty_publications') {
    const fp = role === 'FACULTY'
      ? await prisma.facultyProfile.findFirst({ where: { institutionId: instId, userId }, select: { id: true } })
      : null
    if (role === 'FACULTY' && !fp) {
      return {
        handled: true,
        message: 'No faculty profile found.',
        components: [{ type: 'empty_state', title: 'No publications', description: 'No faculty profile linked.' }],
        source: 'local_postgresql',
        rowCount: 0,
      }
    }
    const rows = await prisma.facultyResearchPaper.findMany({
      where: {
        institutionId: instId,
        ...(fp ? { facultyProfileId: fp.id } : {}),
        ...(!fp && deptFilter ? { facultyProfile: { departmentId: deptFilter } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_ROWS,
      select: { title: true, publication: true, verificationStatus: true, publishedAt: true },
    })
    return {
      handled: true,
      message: `Found ${rows.length} research publication(s).`,
      components: rows.length
        ? [
            {
              type: 'data_table',
              title: 'Faculty Publications',
              columns: ['title', 'venue', 'verification', 'published'],
              rows: rows.map((r) => ({
                title: r.title,
                venue: r.publication ?? '—',
                verification: r.verificationStatus,
                published: fmtDate(r.publishedAt),
              })),
              synthetic: false,
            },
          ]
        : [{ type: 'empty_state', title: 'No publications found', description: 'No matching publication records.' }],
      source: 'local_postgresql',
      rowCount: rows.length,
    }
  }

  // 6. Pending verification queue
  // - FACULTY: strictly limited to explicitly assigned VerificationAssignment rows in the same institution
  // - COORDINATOR: strictly scoped to authorized department(s)
  // - INSTITUTION_ADMIN: strictly scoped to institutionId
  if (toolName === 'get_pending_verifications') {
    let assignedAchIds: string[] | undefined
    let assignedCertIds: string[] | undefined

    if (role === 'FACULTY') {
      const assignments = await prisma.verificationAssignment.findMany({
        where: {
          institutionId: instId,
          assignedToUserId: userId,
          itemType: { in: ['ACHIEVEMENT', 'CERTIFICATION'] },
        },
        select: { itemType: true, itemId: true },
      })
      assignedAchIds = assignments.filter((a) => a.itemType === 'ACHIEVEMENT').map((a) => a.itemId)
      assignedCertIds = assignments.filter((a) => a.itemType === 'CERTIFICATION').map((a) => a.itemId)
      if (assignedAchIds.length === 0 && assignedCertIds.length === 0) {
        return {
          handled: true,
          message: 'You have no pending verification items currently assigned to you.',
          components: [
            {
              type: 'empty_state',
              title: 'No assigned verifications',
              description: 'Pending items appear here only when assigned to your faculty account.',
            },
          ],
          source: 'local_postgresql',
          rowCount: 0,
        }
      }
    }

    const [ach, certs] = await Promise.all([
      assignedAchIds && assignedAchIds.length === 0
        ? Promise.resolve([])
        : prisma.achievement.findMany({
            where: {
              institutionId: instId,
              verificationStatus: 'PENDING',
              ...(deptFilter ? { departmentId: deptFilter } : {}),
              ...(assignedAchIds ? { id: { in: assignedAchIds } } : {}),
            },
            orderBy: { createdAt: 'asc' },
            take: MAX_ROWS,
            select: { id: true, title: true, category: true, createdAt: true },
          }),
      assignedCertIds && assignedCertIds.length === 0
        ? Promise.resolve([])
        : prisma.studentCertification.findMany({
            where: {
              institutionId: instId,
              verificationStatus: 'PENDING',
              ...(deptFilter ? { departmentId: deptFilter } : {}),
              ...(assignedCertIds ? { id: { in: assignedCertIds } } : {}),
            },
            orderBy: { createdAt: 'asc' },
            take: MAX_ROWS,
            select: { id: true, name: true, issuer: true, createdAt: true },
          }),
    ])
    const combined = [
      ...ach.map((a) => ({ title: a.title, type: 'Achievement', detail: a.category, submitted: fmtDate(a.createdAt) })),
      ...certs.map((c) => ({ title: c.name, type: 'Certification', detail: c.issuer ?? '—', submitted: fmtDate(c.createdAt) })),
    ].slice(0, MAX_ROWS)
    return {
      handled: true,
      message:
        role === 'FACULTY'
          ? `Found ${combined.length} pending verification item(s) assigned to you.`
          : `Found ${combined.length} pending verification item(s).`,
      components: combined.length
        ? [
            {
              type: 'data_table',
              title: role === 'FACULTY' ? 'Assigned Pending Verifications' : 'Pending Verifications',
              columns: ['title', 'type', 'detail', 'submitted'],
              rows: combined,
              synthetic: false,
            },
            { type: 'navigation_action', label: 'Open Verifications', route: '/admin/verifications' },
          ]
        : [{ type: 'empty_state', title: 'Queue is clear', description: 'No pending verification items match your scope.' }],
      source: 'local_postgresql',
      rowCount: combined.length,
    }
  }

  // 7. Department / Institution statistics
  if (toolName === 'get_department_statistics') {
    const [achievements, certs, pendingAch, pendingCerts, pubs] = await Promise.all([
      prisma.achievement.count({ where: { institutionId: instId, ...(deptFilter ? { departmentId: deptFilter } : {}) } }),
      prisma.studentCertification.count({ where: { institutionId: instId, ...(deptFilter ? { departmentId: deptFilter } : {}) } }),
      prisma.achievement.count({ where: { institutionId: instId, verificationStatus: 'PENDING', ...(deptFilter ? { departmentId: deptFilter } : {}) } }),
      prisma.studentCertification.count({ where: { institutionId: instId, verificationStatus: 'PENDING', ...(deptFilter ? { departmentId: deptFilter } : {}) } }),
      prisma.facultyResearchPaper.count({
        where: {
          institutionId: instId,
          ...(deptFilter ? { facultyProfile: { departmentId: deptFilter } } : {}),
        },
      }),
    ])
    return {
      handled: true,
      message: 'Here are the current statistics from your authorized scope.',
      components: [
        {
          type: 'kpi_summary',
          title: role === 'COORDINATOR' ? 'Department Statistics' : 'Institution Statistics',
          items: [
            { label: 'Achievements', value: achievements },
            { label: 'Certifications', value: certs },
            { label: 'Pending Verifications', value: pendingAch + pendingCerts },
            { label: 'Faculty Publications', value: pubs },
          ],
        },
      ],
      source: 'local_postgresql',
      rowCount: 1,
    }
  }

  // 8. Achievement statistics / filtered list
  if (toolName === 'get_achievement_statistics') {
    const winnersOnly = rawArgs.includeWinners === true
    const rows = await prisma.achievement.findMany({
      where: {
        institutionId: instId,
        ...(deptFilter ? { departmentId: deptFilter } : {}),
        ...(winnersOnly ? { status: 'WINNER' } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_ROWS,
      select: { title: true, category: true, subcategory: true, status: true, verificationStatus: true, awardedAt: true },
    })
    return {
      handled: true,
      message: `Found ${rows.length} achievement record(s)${winnersOnly ? ' (winners only)' : ''}.`,
      components: rows.length
        ? [
            {
              type: 'data_table',
              title: winnersOnly ? 'Achievement Winners' : 'Achievement Statistics',
              columns: ['title', 'category', 'status', 'verification', 'date'],
              rows: rows.map((r) => ({
                title: r.title,
                category: r.subcategory || r.category,
                status: r.status,
                verification: r.verificationStatus,
                date: fmtDate(r.awardedAt),
              })),
              synthetic: false,
            },
          ]
        : [{ type: 'empty_state', title: 'No matching achievements', description: 'Adjust your filters and try again.' }],
      source: 'local_postgresql',
      rowCount: rows.length,
    }
  }

  // 9. Event participation chart
  if (toolName === 'get_event_participation') {
    const events = await prisma.event.findMany({
      where: { institutionId: instId, ...(deptFilter ? { departmentId: deptFilter } : {}) },
      select: { type: true, _count: { select: { participation: true } } },
    })
    const totals = new Map<string, number>()
    for (const ev of events) {
      totals.set(ev.type, (totals.get(ev.type) ?? 0) + ev._count.participation)
    }
    const data = Array.from(totals.entries()).map(([label, value]) => ({ label, value }))
    return {
      handled: true,
      message: data.length
        ? `Event participation across ${data.length} event category(ies).`
        : 'No event participation records found.',
      components: data.length
        ? [{ type: 'bar_chart', title: 'Event Participation by Type', data }]
        : [{ type: 'empty_state', title: 'No event data', description: 'No events with participation records were found.' }],
      source: 'local_postgresql',
      rowCount: data.length,
    }
  }

  return { handled: false, message: '', components: [], source: 'none', rowCount: 0 }
}
