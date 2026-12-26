import { PortalDashboard } from '@/components/portal-dashboard'
import { StudentAchievementsSection } from '@/components/student/achievements-section'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import {
  listInstitutionAchievementCategories,
  listOwnAchievementsPaginated,
} from '@/lib/server/services/student-achievements'
import { isAchievementEvidenceEnabled } from '@/lib/server/achievement-evidence/config'
import { listOwnAchievementDraftsService } from '@/lib/server/achievement-evidence/service'
import { parseBoundedPage, parseStringParam } from '@/lib/url-params'

export default async function StudentAchievementsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[]; category?: string | string[]; status?: string | string[]; q?: string | string[] }>
}) {
  const params = await searchParams
  const principal = await getCurrentPrincipal()
  const page = parseBoundedPage(params.page)
  const categoryCode = parseStringParam(params.category)
  const rawStatus = parseStringParam(params.status)?.toUpperCase()
  const status =
    rawStatus === 'VERIFIED' || rawStatus === 'PENDING' || rawStatus === 'REJECTED'
      ? rawStatus
      : undefined
  const q = parseStringParam(params.q)

  const evidenceEnabled = isAchievementEvidenceEnabled()
  const [paginated, categories, drafts] = await Promise.all([
    listOwnAchievementsPaginated({ principal, page, pageSize: 10, categoryCode, status, q }),
    listInstitutionAchievementCategories({ principal }),
    evidenceEnabled ? listOwnAchievementDraftsService(principal) : Promise.resolve([]),
  ])

  return (
    <PortalDashboard
      portal="student"
      content={
        <StudentAchievementsSection
          items={paginated.items}
          total={paginated.total}
          page={paginated.page}
          pageSize={paginated.pageSize}
          categories={categories}
          activeCategoryCode={categoryCode}
          activeStatus={status ?? 'ALL'}
          activeQuery={q ?? ''}
          achievementEvidenceEnabled={evidenceEnabled}
          initialDrafts={drafts.map((d) => ({
            id: d.id,
            title: d.title,
            categoryCode: d.categoryCode,
            organizer: d.organizer,
            awardedAt: d.awardedAt ? d.awardedAt.toISOString() : null,
            primaryCertificateDocumentId: d.primaryCertificateDocumentId,
            version: d.version,
            lastSavedAt: d.lastSavedAt.toISOString(),
          }))}
        />
      }
    />
  )
}
