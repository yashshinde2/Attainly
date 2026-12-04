export interface DepartmentSpec {
  code: 'CSE' | 'DSE' | 'ETC' | 'EE' | 'GE'
  name: string
  courseCode?: string
  courseName?: string
  studentTarget: number
  facultyTarget: number
}

export interface BatchSpec {
  batchLabel: string
  admissionYear: number
  yearLabel: string
  currentSemester: number
  completedSemesters: number
  graduationYear: number
  perDeptCounts: Record<'CSE' | 'DSE' | 'ETC' | 'EE', number>
}

export interface AcademicYearSpec {
  label: string
  startDate: string
  endDate: string
  isCurrent: boolean
}

export interface DemoSeedConfig {
  seedVersion: string
  referenceDate: string
  demoBannerText: string
  evidenceWatermarkText: string
  institution: {
    id: string
    slug: string
    name: string
    location: string
    emailDomain: string
  }
  controlInstitution: {
    id: string
    slug: string
    name: string
    emailDomain: string
  }
  departments: DepartmentSpec[]
  academicYears: AcademicYearSpec[]
  batches: BatchSpec[]
  eventsTarget: number
  participationsTarget: number
  allowlistedEmails: string[]
  /** Optional per-account credential overrides; otherwise distinct strong per-account defaults are used in non-production. */
  allowlistedCredentials?: Record<string, string>
}

export const DEFAULT_DEMO_SEED_CONFIG: DemoSeedConfig = {
  seedVersion: '13B.1',
  referenceDate: '2026-12-02',
  demoBannerText: 'Synthetic Demonstration — Not Official Institutional Data',
  evidenceWatermarkText: 'DEMO / NOT VALID AS OFFICIAL EVIDENCE',
  institution: {
    id: 'demo_inst_dypsem_kolhapur',
    slug: 'dypsem-kolhapur-demo',
    name: 'D. Y. Patil School of Engineering and Management, Kolhapur',
    location: 'Kolhapur, Maharashtra, India',
    emailDomain: 'dypsem.attainly.demo',
  },
  controlInstitution: {
    id: 'demo_inst_control_tenant',
    slug: 'control-tenant-demo',
    name: 'Kolhapur Control Engineering Institute (Synthetic Tenant)',
    emailDomain: 'control.attainly.demo',
  },
  departments: [
    {
      code: 'CSE',
      name: 'Computer Science & Engineering',
      courseCode: 'BTECH-CSE',
      courseName: 'B.Tech in Computer Science & Engineering',
      studentTarget: 600,
      facultyTarget: 36,
    },
    {
      code: 'DSE',
      name: 'Data Science Engineering',
      courseCode: 'BTECH-DSE',
      courseName: 'B.Tech in Data Science Engineering',
      studentTarget: 200,
      facultyTarget: 14,
    },
    {
      code: 'ETC',
      name: 'Electronics & Telecommunication Engineering',
      courseCode: 'BTECH-ETC',
      courseName: 'B.Tech in Electronics & Telecommunication Engineering',
      studentTarget: 200,
      facultyTarget: 14,
    },
    {
      code: 'EE',
      name: 'Electrical Engineering',
      courseCode: 'BTECH-EE',
      courseName: 'B.Tech in Electrical Engineering',
      studentTarget: 200,
      facultyTarget: 14,
    },
    {
      code: 'GE',
      name: 'General Engineering',
      studentTarget: 0,
      facultyTarget: 12,
    },
  ],
  academicYears: [
    {
      label: '2023-24',
      startDate: '2023-07-01T00:00:00.000Z',
      endDate: '2024-06-30T23:59:59.000Z',
      isCurrent: false,
    },
    {
      label: '2024-25',
      startDate: '2024-07-01T00:00:00.000Z',
      endDate: '2025-06-30T23:59:59.000Z',
      isCurrent: false,
    },
    {
      label: '2025-26',
      startDate: '2025-07-01T00:00:00.000Z',
      endDate: '2026-06-30T23:59:59.000Z',
      isCurrent: false,
    },
    {
      label: '2026-27',
      startDate: '2026-07-01T00:00:00.000Z',
      endDate: '2027-06-30T23:59:59.000Z',
      isCurrent: true,
    },
  ],
  batches: [
    {
      batchLabel: '2023-27',
      admissionYear: 2023,
      yearLabel: 'Fourth Year',
      currentSemester: 7,
      completedSemesters: 6,
      graduationYear: 2027,
      perDeptCounts: { CSE: 150, DSE: 50, ETC: 50, EE: 50 },
    },
    {
      batchLabel: '2024-28',
      admissionYear: 2024,
      yearLabel: 'Third Year',
      currentSemester: 5,
      completedSemesters: 4,
      graduationYear: 2028,
      perDeptCounts: { CSE: 150, DSE: 50, ETC: 50, EE: 50 },
    },
    {
      batchLabel: '2025-29',
      admissionYear: 2025,
      yearLabel: 'Second Year',
      currentSemester: 3,
      completedSemesters: 2,
      graduationYear: 2029,
      perDeptCounts: { CSE: 150, DSE: 50, ETC: 50, EE: 50 },
    },
    {
      batchLabel: '2026-30',
      admissionYear: 2026,
      yearLabel: 'First Year',
      currentSemester: 1,
      completedSemesters: 0,
      graduationYear: 2030,
      perDeptCounts: { CSE: 150, DSE: 50, ETC: 50, EE: 50 },
    },
  ],
  eventsTarget: 80,
  participationsTarget: 2400,
  allowlistedEmails: [
    'admin@dypsem.attainly.demo',
    'coordinator.cse@dypsem.attainly.demo',
    'faculty.cse.rich@dypsem.attainly.demo',
    'student.cse.rich@dypsem.attainly.demo',
    'student.cse.empty@dypsem.attainly.demo',
    'admin@control.attainly.demo',
    'student@control.attainly.demo',
  ],
}

export const DEMO_CREDENTIAL_ENV_KEYS: Record<string, string> = {
  'admin@dypsem.attainly.demo': 'DEMO_CRED_ADMIN',
  'coordinator.cse@dypsem.attainly.demo': 'DEMO_CRED_COORD_CSE',
  'faculty.cse.rich@dypsem.attainly.demo': 'DEMO_CRED_FACULTY_RICH',
  'student.cse.rich@dypsem.attainly.demo': 'DEMO_CRED_STUDENT_RICH',
  'student.cse.empty@dypsem.attainly.demo': 'DEMO_CRED_STUDENT_EMPTY',
  'admin@control.attainly.demo': 'DEMO_CRED_CTRL_ADMIN',
  'student@control.attainly.demo': 'DEMO_CRED_CTRL_STUDENT',
}

export const LOCAL_TEST_DEMO_PASSWORDS: Record<string, string> = {
  'admin@dypsem.attainly.demo': 'Dypsem#Admin$2026!9a',
  'coordinator.cse@dypsem.attainly.demo': 'Dypsem#Coord$2026!4b',
  'faculty.cse.rich@dypsem.attainly.demo': 'Dypsem#Fac$2026!7c',
  'student.cse.rich@dypsem.attainly.demo': 'Dypsem#StuRich$2026!2d',
  'student.cse.empty@dypsem.attainly.demo': 'Dypsem#StuEmpty$2026!5e',
  'admin@control.attainly.demo': 'Ctrl#Admin$2026!8f',
  'student@control.attainly.demo': 'Ctrl#Stu$2026!3g',
}

export function resolveDemoSeedCredentials(options: {
  allowlistedEmails: string[]
  overrides?: Record<string, string>
  requireExternal: boolean
}): Record<string, string> {
  const resolved: Record<string, string> = {}
  const seen = new Set<string>()
  const fallbackSet = new Set(Object.values(LOCAL_TEST_DEMO_PASSWORDS))

  for (const email of options.allowlistedEmails) {
    const envKey = DEMO_CREDENTIAL_ENV_KEYS[email]
    const fromNamedEnv = envKey ? process.env[envKey] : undefined
    const candidate = options.requireExternal
      ? fromNamedEnv
      : (fromNamedEnv ?? options.overrides?.[email] ?? LOCAL_TEST_DEMO_PASSWORDS[email])

    if (!candidate || candidate.length < 12) {
      throw new Error(
        `Live demo seed requires externally supplied DEMO_CRED_* environment credential (${envKey ?? 'DEMO_CRED_ADMIN'}) for ${email}.`,
      )
    }
    if (options.requireExternal && fallbackSet.has(candidate)) {
      throw new Error(
        `Live demo seed rejects local fallback credential in ${envKey ?? 'DEMO_CRED_*'} for ${email}.`,
      )
    }
    if (seen.has(candidate)) {
      throw new Error(`Demo seed credentials must be unique per allowlisted account (duplicate for ${email}).`)
    }
    seen.add(candidate)
    resolved[email] = candidate
  }

  return resolved
}
