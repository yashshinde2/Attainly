import type { ReportEntityType } from '@/lib/reporting-registry'

export interface ReportPurposeQuestion {
  id: string
  question: string
  shortLabel: string
  entityType: ReportEntityType
}

/**
 * Compact purpose-based institutional questions mapped strictly to existing REPORT_REGISTRY presets.
 * Never introduces a second reporting calculation engine.
 */
export const REPORT_PURPOSE_QUESTIONS: readonly ReportPurposeQuestion[] = [
  {
    id: 'q:placements',
    question: 'How many students are placed?',
    shortLabel: 'Placed students',
    entityType: 'PLACEMENTS',
  },
  {
    id: 'q:internships',
    question: 'Which students completed internships?',
    shortLabel: 'Internships',
    entityType: 'INTERNSHIPS',
  },
  {
    id: 'q:hackathons',
    question: 'Who participated in hackathons?',
    shortLabel: 'Hackathons',
    entityType: 'HACKATHONS',
  },
  {
    id: 'q:research',
    question: 'Which faculty published research?',
    shortLabel: 'Faculty research',
    entityType: 'RESEARCH_PUBLICATIONS',
  },
  {
    id: 'q:incomplete',
    question: 'Which profiles are incomplete?',
    shortLabel: 'Incomplete profiles',
    entityType: 'COMPLETENESS_LAGGARDS',
  },
  {
    id: 'q:overdue',
    question: 'Which verification requests are overdue?',
    shortLabel: 'Overdue queue',
    entityType: 'VERIFICATION_AGING',
  },
  {
    id: 'q:events',
    question: 'How many people attended institutional events?',
    shortLabel: 'Event attendance',
    entityType: 'EVENTS',
  },
  {
    id: 'q:accreditation',
    question: 'What information is available for accreditation?',
    shortLabel: 'Accreditation coverage',
    entityType: 'CRITERION_COVERAGE',
  },
]
