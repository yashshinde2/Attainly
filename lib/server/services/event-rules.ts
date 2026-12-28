export interface EventCategorySeed {
  code: string
  label: string
  subcategories: string[]
  legacyType: 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL'
  achievementCategory: 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL'
}

export const DEFAULT_EVENT_CATEGORIES: EventCategorySeed[] = [
  {
    code: 'HACKATHON',
    label: 'Hackathon',
    subcategories: ['24-Hour Hackathon', 'Ideathon', 'Code Sprint', 'AI/ML Challenge'],
    legacyType: 'TECHNICAL',
    achievementCategory: 'TECHNICAL',
  },
  {
    code: 'WORKSHOP',
    label: 'Workshop',
    subcategories: ['Hands-on Lab', 'Bootcamp', 'Skill Workshop', 'Tool Training'],
    legacyType: 'TECHNICAL',
    achievementCategory: 'TECHNICAL',
  },
  {
    code: 'SEMINAR',
    label: 'Seminar & Guest Lecture',
    subcategories: ['Guest Lecture', 'Industry Talk', 'Webinar', 'Panel Discussion'],
    legacyType: 'NON_TECHNICAL',
    achievementCategory: 'NON_TECHNICAL',
  },
  {
    code: 'SPORTS',
    label: 'Sports & Athletics',
    subcategories: ['Indoor', 'Outdoor', 'Inter-Department', 'Annual Meet'],
    legacyType: 'SPORTS',
    achievementCategory: 'SPORTS',
  },
  {
    code: 'CULTURAL',
    label: 'Cultural Activity',
    subcategories: ['Music & Dance', 'Fine Arts', 'Literary & Debate', 'Annual Fest'],
    legacyType: 'CULTURAL',
    achievementCategory: 'CULTURAL',
  },
  {
    code: 'ACADEMIC_COMPETITION',
    label: 'Academic Competition',
    subcategories: ['Paper Presentation', 'Project Expo', 'Quiz', 'Coding Contest'],
    legacyType: 'TECHNICAL',
    achievementCategory: 'TECHNICAL',
  },
  {
    code: 'SOCIAL_OUTREACH',
    label: 'Social Outreach & NSS',
    subcategories: ['Community Service', 'Blood Donation', 'Environmental Drive', 'Awareness Camp'],
    legacyType: 'NON_TECHNICAL',
    achievementCategory: 'NON_TECHNICAL',
  },
]

export function mapCategoryToLegacyType(
  categoryCode: string | null | undefined,
): 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL' {
  if (!categoryCode) return 'TECHNICAL'
  const upper = categoryCode.trim().toUpperCase()
  const match = DEFAULT_EVENT_CATEGORIES.find((c) => c.code === upper)
  if (match) return match.legacyType
  if (upper === 'SPORTS' || upper === 'CULTURAL' || upper === 'NON_TECHNICAL' || upper === 'TECHNICAL') {
    return upper
  }
  if (upper === 'ACADEMIC' || upper === 'RESEARCH') return 'TECHNICAL'
  if (upper === 'ENTREPRENEURSHIP' || upper === 'PROFESSIONAL' || upper === 'LEADERSHIP' || upper === 'SOCIAL_SERVICE') {
    return 'NON_TECHNICAL'
  }
  return 'TECHNICAL'
}

export function mapCategoryToAchievementCategory(
  categoryCode: string | null | undefined,
  legacyType: string,
): 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL' {
  const upper = categoryCode?.trim().toUpperCase()
  const match = DEFAULT_EVENT_CATEGORIES.find((c) => c.code === upper)
  if (match) return match.achievementCategory
  if (upper === 'SPORTS' || upper === 'CULTURAL' || upper === 'NON_TECHNICAL' || upper === 'TECHNICAL') {
    return upper
  }
  if (upper === 'ACADEMIC' || upper === 'RESEARCH') return 'TECHNICAL'
  if (upper === 'ENTREPRENEURSHIP' || upper === 'PROFESSIONAL' || upper === 'LEADERSHIP' || upper === 'SOCIAL_SERVICE') {
    return 'NON_TECHNICAL'
  }
  if (legacyType === 'SPORTS') return 'SPORTS'
  if (legacyType === 'CULTURAL') return 'CULTURAL'
  if (legacyType === 'NON_TECHNICAL') return 'NON_TECHNICAL'
  return 'TECHNICAL'
}

export interface EligibilityEventInput {
  status: string
  registrationDeadline: Date | null
  capacity: number | null
  eligibilityRoles: string[]
  eligibleDepartmentIds: string[]
  eligibleBatches: number[]
  currentParticipantCount: number
  isAlreadyRegistered: boolean
}

export interface EligibilityUserContext {
  portalRole: 'STUDENT' | 'FACULTY' | 'ADMIN'
  departmentId: string | null
  admissionYear: number | null
}

export function checkEventEligibility(
  event: EligibilityEventInput,
  user: EligibilityUserContext,
  now: Date = new Date(),
): { eligible: boolean; reason?: string } {
  if (event.isAlreadyRegistered) {
    return { eligible: true }
  }
  if (event.status !== 'PUBLISHED') {
    return { eligible: false, reason: `Registration is closed (status: ${event.status.toLowerCase()}).` }
  }
  if (event.registrationDeadline && now > event.registrationDeadline) {
    return { eligible: false, reason: 'Registration deadline has passed.' }
  }
  if (event.capacity !== null && event.capacity > 0 && event.currentParticipantCount >= event.capacity) {
    return { eligible: false, reason: 'Event capacity is full.' }
  }
  if (
    event.eligibilityRoles.length > 0 &&
    user.portalRole !== 'ADMIN' &&
    !event.eligibilityRoles.includes(user.portalRole)
  ) {
    return { eligible: false, reason: `Restricted to ${event.eligibilityRoles.join(' / ').toLowerCase()}s.` }
  }
  if (
    event.eligibleDepartmentIds.length > 0 &&
    (!user.departmentId || !event.eligibleDepartmentIds.includes(user.departmentId))
  ) {
    return { eligible: false, reason: 'Restricted to specific eligible departments.' }
  }
  if (
    event.eligibleBatches.length > 0 &&
    user.portalRole === 'STUDENT' &&
    (!user.admissionYear || !event.eligibleBatches.includes(user.admissionYear))
  ) {
    return { eligible: false, reason: `Restricted to batches: ${event.eligibleBatches.join(', ')}.` }
  }
  return { eligible: true }
}

export function generateCertificateRef(eventId: string, userId: string, year: number): string {
  const evtCode = eventId.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()
  const usrCode = userId.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()
  return `ATT-${year}-${evtCode}-${usrCode}`
}

export const ATTENDANCE_WITHDRAWAL_REASON =
  'Withdrawn automatically: event attendance corrected or confirmation revoked.'

export type EffectiveAttendanceTarget = 'PENDING' | 'PRESENT' | 'ABSENT'

export interface ExistingParticipationForTransition {
  registrationStatus: string
  attendanceStatus: string
  role: string
  position: string | null
  certificateRef: string | null
  certificateUrl: string | null
  confirmedAt: Date | null
  confirmedByUserId: string | null
  syncedAchievementId: string | null
  syncedContributionId: string | null
}

export interface AttendanceTransitionResult {
  registrationStatus: 'REGISTERED' | 'CONFIRMED' | 'ABSENT'
  attendanceStatus: EffectiveAttendanceTarget
  confirmedAt: Date | null
  confirmedByUserId: string | null
  shouldClearCertificateRef: boolean
  shouldClearResultDetails: boolean
  shouldWithdrawSyncedRecord: boolean
  shouldSync: boolean
  downgradeWinnerToParticipant: boolean
}

/**
 * Single authoritative attendance transition matrix (Phase 13D.8E.1B.3D A01/A02/A03).
 *
 * Guarantees that registrationStatus, attendanceStatus, confirmation metadata,
 * certificate refs, and downstream profile sync are always mutually consistent:
 *  - CANCELLED -> any update rejected (must re-register explicitly first)
 *  - Any active -> PENDING: registrationStatus=REGISTERED, attendanceStatus=PENDING, clears confirmation & certRef, withdraws synced record
 *  - Any active -> PRESENT (confirm=false): registrationStatus=REGISTERED, attendanceStatus=PRESENT, clears confirmation & certRef, withdraws synced record
 *  - Any active -> PRESENT (confirm=true, requires event COMPLETED): registrationStatus=CONFIRMED, attendanceStatus=PRESENT, sets confirmation, syncs profile
 *  - Any active -> ABSENT: registrationStatus=ABSENT, attendanceStatus=ABSENT, clears confirmation, certRef, certUrl, position, downgrades WINNER -> PARTICIPANT, withdraws synced record
 */
export function resolveAttendanceTransition(input: {
  existing: ExistingParticipationForTransition
  attendanceStatus: EffectiveAttendanceTarget
  confirmParticipation: boolean
  actorUserId: string
  now?: Date
}): AttendanceTransitionResult {
  const { existing, attendanceStatus, confirmParticipation, actorUserId } = input
  const now = input.now ?? new Date()

  if (existing.registrationStatus === 'CANCELLED') {
    throw new Error('Cannot modify attendance or confirm a cancelled registration. Re-register explicitly first.')
  }

  const wasConfirmed = existing.registrationStatus === 'CONFIRMED' || existing.registrationStatus === 'ATTENDED'
  const isConfirming = attendanceStatus === 'PRESENT' && confirmParticipation

  if (isConfirming) {
    return {
      registrationStatus: 'CONFIRMED',
      attendanceStatus: 'PRESENT',
      confirmedAt: existing.confirmedAt ?? now,
      confirmedByUserId: existing.confirmedByUserId ?? actorUserId,
      shouldClearCertificateRef: false,
      shouldClearResultDetails: false,
      shouldWithdrawSyncedRecord: false,
      shouldSync: true,
      downgradeWinnerToParticipant: false,
    }
  }

  if (attendanceStatus === 'ABSENT') {
    return {
      registrationStatus: 'ABSENT',
      attendanceStatus: 'ABSENT',
      confirmedAt: null,
      confirmedByUserId: null,
      shouldClearCertificateRef: Boolean(existing.certificateRef),
      shouldClearResultDetails: Boolean(existing.certificateUrl || existing.position),
      shouldWithdrawSyncedRecord: Boolean(existing.syncedAchievementId || existing.syncedContributionId || wasConfirmed),
      shouldSync: false,
      downgradeWinnerToParticipant: existing.role === 'WINNER',
    }
  }

  if (attendanceStatus === 'PENDING') {
    return {
      registrationStatus: 'REGISTERED',
      attendanceStatus: 'PENDING',
      confirmedAt: null,
      confirmedByUserId: null,
      shouldClearCertificateRef: Boolean(existing.certificateRef),
      shouldClearResultDetails: false,
      shouldWithdrawSyncedRecord: Boolean(existing.syncedAchievementId || existing.syncedContributionId || wasConfirmed),
      shouldSync: false,
      downgradeWinnerToParticipant: false,
    }
  }

  // attendanceStatus === 'PRESENT' && !confirmParticipation
  // Explicitly separates physical attendance (PRESENT) from administrative confirmation (CONFIRMED).
  // Also fixes ABSENT -> PRESENT without confirmation leaving registrationStatus=ABSENT.
  return {
    registrationStatus: 'REGISTERED',
    attendanceStatus: 'PRESENT',
    confirmedAt: null,
    confirmedByUserId: null,
    shouldClearCertificateRef: Boolean(existing.certificateRef),
    shouldClearResultDetails: false,
    shouldWithdrawSyncedRecord: Boolean(existing.syncedAchievementId || existing.syncedContributionId || wasConfirmed),
    shouldSync: false,
    downgradeWinnerToParticipant: false,
  }
}
