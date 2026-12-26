import { normalizeSearchText } from '@/lib/classifications/search'

export interface UniversalSearchIntentItem {
  id: string
  category: 'PAGE' | 'ACTION' | 'REPORT'
  title: string
  subtitle: string
  href: string
  aliases: readonly string[]
  requiredAnyPermission: readonly string[]
}

/**
 * Explicit allowlisted destinations for deterministic universal search intent resolution.
 * Never invents routes, never performs mutations, and always gates by principal permissions.
 */
const INTENT_CATALOG: readonly UniversalSearchIntentItem[] = [
  // Student destinations & actions
  {
    id: 'intent:student:add-achievement',
    category: 'ACTION',
    title: 'Add Achievement',
    subtitle: 'Log hackathon, sports, cultural, or technical milestone',
    href: '/student/achievements',
    aliases: ['add achievement', 'hackathon', 'sports', 'cultural', 'award', 'competition'],
    requiredAnyPermission: ['achievement:create_own'],
  },
  {
    id: 'intent:student:add-cert',
    category: 'ACTION',
    title: 'Add Certification',
    subtitle: 'Track course certificates & credential IDs',
    href: '/student/certifications',
    aliases: ['add certificate', 'cert', 'certificate', 'certification', 'mooc', 'nptel'],
    requiredAnyPermission: ['student_profile:edit_own'],
  },
  {
    id: 'intent:student:resume',
    category: 'PAGE',
    title: 'My Resume',
    subtitle: 'Build and export student resume PDF',
    href: '/student/resume',
    aliases: ['my resume', 'resume', 'cv', 'download resume'],
    requiredAnyPermission: ['student_profile:read_own'],
  },
  {
    id: 'intent:student:research',
    category: 'PAGE',
    title: 'Student Research & Patents',
    subtitle: 'Research papers, publications, and patents',
    href: '/student/research',
    aliases: ['research paper', 'paper', 'patent', 'publication'],
    requiredAnyPermission: ['student_profile:read_own'],
  },
  {
    id: 'intent:student:career',
    category: 'PAGE',
    title: 'Career & Placements',
    subtitle: 'Placement offers and graduate outcome',
    href: '/student/career',
    aliases: ['job', 'placement', 'offer', 'career', 'package'],
    requiredAnyPermission: ['student_profile:read_own'],
  },
  {
    id: 'intent:student:projects',
    category: 'PAGE',
    title: 'My Projects',
    subtitle: 'Manage manual and GitHub-imported projects',
    href: '/student/projects',
    aliases: ['my projects', 'projects', 'github projects', 'portfolio projects'],
    requiredAnyPermission: ['student_profile:read_own'],
  },
  {
    id: 'intent:student:documents',
    category: 'PAGE',
    title: 'My Documents',
    subtitle: 'Uploaded certificates and evidence vault',
    href: '/student/documents',
    aliases: ['my documents', 'documents', 'evidence', 'uploads'],
    requiredAnyPermission: ['student_profile:read_own'],
  },

  // Faculty destinations & actions
  {
    id: 'intent:faculty:fdp',
    category: 'ACTION',
    title: 'Add FDP / STTP',
    subtitle: 'Faculty development programmes & workshops',
    href: '/faculty/development',
    aliases: ['add fdp', 'fdp', 'sttp', 'workshop', 'training', 'faculty development'],
    requiredAnyPermission: ['faculty_profile:edit_own'],
  },
  {
    id: 'intent:faculty:projects',
    category: 'PAGE',
    title: 'My Projects',
    subtitle: 'Manage faculty manual and GitHub-imported projects',
    href: '/faculty/projects',
    aliases: ['my projects', 'projects', 'faculty projects', 'github projects'],
    requiredAnyPermission: ['faculty_profile:read_own'],
  },
  {
    id: 'intent:faculty:workload',
    category: 'PAGE',
    title: 'Teaching Workload',
    subtitle: 'Academic year subjects, divisions & hours',
    href: '/faculty/experience',
    aliases: ['workload', 'teaching', 'teaching load', 'experience'],
    requiredAnyPermission: ['faculty_profile:read_own'],
  },
  {
    id: 'intent:faculty:cv',
    category: 'PAGE',
    title: 'Academic CV',
    subtitle: 'Faculty curriculum vitae & PDF export',
    href: '/faculty/cv',
    aliases: ['academic cv', 'cv', 'curriculum vitae', 'faculty cv'],
    requiredAnyPermission: ['faculty_profile:read_own'],
  },
  {
    id: 'intent:faculty:research',
    category: 'PAGE',
    title: 'Faculty Research & Grants',
    subtitle: 'Publications, DOIs, patents, grants',
    href: '/faculty/research',
    aliases: ['research paper', 'publication', 'grant', 'patent', 'doi', 'paper', 'faculty grants'],
    requiredAnyPermission: ['faculty_profile:read_own'],
  },

  // Admin / Coordinator destinations & reports
  {
    id: 'intent:admin:verifications',
    category: 'PAGE',
    title: 'Verification Center',
    subtitle: 'Review pending student & faculty submissions',
    href: '/admin/verifications',
    aliases: ['verify', 'verification', 'pending', 'queue', 'review'],
    requiredAnyPermission: ['record:verify'],
  },
  {
    id: 'intent:admin:pending-certs',
    category: 'ACTION',
    title: 'Pending Certifications',
    subtitle: 'Verification queue filtered to student certifications',
    href: '/admin/verifications?itemType=CERTIFICATION',
    aliases: ['pending certificates', 'pending certifications', 'verify cert', 'student certifications'],
    requiredAnyPermission: ['record:verify'],
  },
  {
    id: 'intent:admin:faculty-patents',
    category: 'ACTION',
    title: 'Faculty Patents Queue',
    subtitle: 'Verification queue filtered to faculty patents',
    href: '/admin/verifications?itemType=FACULTY_PATENT',
    aliases: ['faculty patents', 'verify patent', 'pending patents'],
    requiredAnyPermission: ['record:verify'],
  },
  {
    id: 'intent:admin:overdue-verifications',
    category: 'ACTION',
    title: 'Overdue Verifications',
    subtitle: 'Pending submissions older than 7 days',
    href: '/admin/verifications?overdueOnly=1',
    aliases: ['overdue verifications', 'overdue queue', 'overdue', 'sla breach'],
    requiredAnyPermission: ['record:verify'],
  },
  {
    id: 'intent:admin:assigned-to-me',
    category: 'ACTION',
    title: 'Assigned to Me',
    subtitle: 'Verification items assigned to your account',
    href: '/admin/verifications?assignedToMe=1',
    aliases: ['assigned to me', 'my verifications', 'my queue'],
    requiredAnyPermission: ['record:verify'],
  },
  {
    id: 'intent:admin:unassigned-verifications',
    category: 'ACTION',
    title: 'Unassigned Verifications',
    subtitle: 'Pending records awaiting reviewer assignment',
    href: '/admin/verifications?unassignedOnly=1',
    aliases: ['unassigned', 'unassigned verifications', 'unassigned queue'],
    requiredAnyPermission: ['record:verify'],
  },
  {
    id: 'intent:admin:missing-evidence',
    category: 'ACTION',
    title: 'Missing Evidence Queue',
    subtitle: 'Pending records submitted without supporting documents',
    href: '/admin/verifications?missingEvidenceOnly=1',
    aliases: ['missing evidence', 'no attachment', 'missing documents', 'students with missing documents'],
    requiredAnyPermission: ['record:verify'],
  },
  {
    id: 'intent:admin:data-quality',
    category: 'PAGE',
    title: 'Data Quality & System Health',
    subtitle: 'Operational health, queue status, integrity checks & missing departments',
    href: '/admin?tab=data-quality',
    aliases: ['data quality', 'data integrity', 'missing department', 'integrity audit', 'system health', 'health center', 'failed jobs', 'export queue'],
    requiredAnyPermission: ['user:manage', 'report:view'],
  },
  {
    id: 'intent:admin:report-data-quality',
    category: 'REPORT',
    title: 'Data Quality Report',
    subtitle: 'Missing evidence, unverified records & audit gaps',
    href: '/admin/reports?type=DATA_QUALITY',
    aliases: ['data quality report', 'missing documents report', 'incomplete evidence'],
    requiredAnyPermission: ['report:view'],
  },
  {
    id: 'intent:admin:report-placements',
    category: 'REPORT',
    title: 'Placements Report',
    subtitle: 'Offers received vs. distinct placed students',
    href: '/admin/reports?type=PLACEMENTS',
    aliases: ['placement report', 'placed students', 'cse placements', 'recruitment report'],
    requiredAnyPermission: ['report:view'],
  },
  {
    id: 'intent:admin:report-hackathons',
    category: 'REPORT',
    title: 'Hackathons Report',
    subtitle: 'Technical competitions & hackathon participation',
    href: '/admin/reports?type=HACKATHONS',
    aliases: ['hackathon report', 'hackathons', 'coding competitions'],
    requiredAnyPermission: ['report:view'],
  },
  {
    id: 'intent:admin:report-workload',
    category: 'REPORT',
    title: 'Faculty Workload Report',
    subtitle: 'Semester-based teaching assignments & hours',
    href: '/admin/reports?type=FACULTY_WORKLOAD',
    aliases: ['workload report', 'teaching workload report', '2026-27 workload', '2025-26 workload'],
    requiredAnyPermission: ['report:view'],
  },
  {
    id: 'intent:admin:report-incomplete',
    category: 'REPORT',
    title: 'Incomplete Profiles Report',
    subtitle: 'Profiles missing required accreditation fields',
    href: '/admin/reports?type=COMPLETENESS_LAGGARDS',
    aliases: ['incomplete profiles', 'profile completeness', 'missing fields'],
    requiredAnyPermission: ['report:view'],
  },
  {
    id: 'intent:admin:reports',
    category: 'REPORT',
    title: 'Report Studio',
    subtitle: 'Run 20 institutional report presets & exports',
    href: '/admin/reports',
    aliases: ['report', 'reports', 'analytics', 'export', 'report studio'],
    requiredAnyPermission: ['report:view'],
  },
  {
    id: 'intent:admin:events',
    category: 'PAGE',
    title: 'Events Management',
    subtitle: 'Create events, attendance, results & sync',
    href: '/admin/events',
    aliases: ['event', 'events', 'create event', 'attendance', 'hackathon'],
    requiredAnyPermission: ['event:create', 'event:view'],
  },
  {
    id: 'intent:admin:students',
    category: 'PAGE',
    title: 'Student Directory',
    subtitle: 'Search & manage student profiles',
    href: '/admin/students',
    aliases: ['student directory', 'students', 'enrollment'],
    requiredAnyPermission: ['user:manage', 'report:view'],
  },
  {
    id: 'intent:admin:faculty',
    category: 'PAGE',
    title: 'Faculty Directory',
    subtitle: 'Search & manage faculty profiles',
    href: '/admin/faculty',
    aliases: ['faculty directory', 'faculty', 'teachers'],
    requiredAnyPermission: ['user:manage', 'report:view'],
  },
  {
    id: 'intent:admin:documents',
    category: 'PAGE',
    title: 'Document Vault',
    subtitle: 'Inspect uploaded institutional evidence',
    href: '/admin/documents',
    aliases: ['document vault', 'vault', 'documents'],
    requiredAnyPermission: ['user:manage', 'report:view'],
  },
  {
    id: 'intent:admin:access-management',
    category: 'PAGE',
    title: 'Access Management',
    subtitle: 'Manage time-bound event and department report delegations',
    href: '/admin/access-management',
    aliases: ['manage access', 'grant access', 'revoke access', 'access management', 'delegation'],
    requiredAnyPermission: ['institution:manage', 'role:manage'],
  },
  {
    id: 'intent:admin:expiring-delegations',
    category: 'ACTION',
    title: 'Expiring Responsibilities',
    subtitle: 'Delegated responsibilities expiring within 7 days',
    href: '/admin/access-management?status=EXPIRING_SOON',
    aliases: ['expiring responsibilities', 'expiring grants', 'expiring delegations', 'renew access'],
    requiredAnyPermission: ['institution:manage', 'role:manage'],
  },
  {
    id: 'intent:shared:my-responsibilities',
    category: 'PAGE',
    title: 'My Responsibilities',
    subtitle: 'View assigned event and department report responsibilities',
    href: '/responsibilities',
    aliases: ['my responsibilities', 'my assigned events', 'my delegated reports', 'responsibilities'],
    requiredAnyPermission: ['faculty_profile:read_own', 'student_profile:read_own'],
  },
]

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
    } else {
      if (++edits > 1) return false
      if (a.length > b.length) i++
      else if (b.length > a.length) j++
      else {
        i++
        j++
      }
    }
  }
  if (i < a.length || j < b.length) edits++
  return edits <= 1
}

/**
 * Resolves up to `limit` deterministic, authorized navigation/action/report suggestions.
 */
export function resolveAuthorizedSearchIntents(
  permissions: readonly string[],
  rawQuery: string,
  limit = 6,
): Array<Pick<UniversalSearchIntentItem, 'id' | 'category' | 'title' | 'subtitle' | 'href'>> {
  const permSet = new Set(permissions)
  const authorized = INTENT_CATALOG.filter((item) =>
    item.requiredAnyPermission.some((p) => permSet.has(p)),
  )
  const q = normalizeSearchText(rawQuery)
  if (!q) {
    return authorized.slice(0, limit).map(({ id, category, title, subtitle, href }) => ({
      id, category, title, subtitle, href,
    }))
  }

  const tokens = q.split(' ').filter(Boolean)
  const scored: Array<{ item: UniversalSearchIntentItem; rank: number }> = []
  for (const item of authorized) {
    const title = normalizeSearchText(item.title)
    const aliases = item.aliases.map((a) => normalizeSearchText(a))
    const subtitle = normalizeSearchText(item.subtitle)
    let rank: number | null = null
    if (title === q || aliases.includes(q)) rank = 0
    else if (title.startsWith(q) || aliases.some((a) => a.startsWith(q))) rank = 1
    else if (title.includes(q) || aliases.some((a) => a.includes(q))) rank = 2
    else {
      const hay = [title, subtitle, ...aliases].join(' ')
      if (tokens.every((t) => hay.includes(t))) rank = 3
      else {
        const hayWords = hay.split(' ').filter((w) => w.length >= 4)
        const fuzzyHit = tokens.every(
          (t) =>
            hay.includes(t) ||
            (t.length >= 4 && hayWords.some((w) => editDistanceAtMostOne(t, w))),
        )
        if (fuzzyHit) rank = 4
      }
    }
    if (rank !== null) scored.push({ item, rank })
  }

  return scored
    .sort((a, b) => a.rank - b.rank || a.item.title.localeCompare(b.item.title))
    .slice(0, limit)
    .map(({ item: { id, category, title, subtitle, href } }) => ({
      id, category, title, subtitle, href,
    }))
}
