import { PortalDashboard } from '@/components/portal-dashboard'
import { StudentAchievementsSection } from '@/components/student/achievements-section'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import {
  listInstitutionAchievementCategories,
  listOwnAchievementsPaginated,
} from '@/lib/server/services/student-achievements'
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

  const [paginated, categories] = await Promise.all([
    listOwnAchievementsPaginated({ principal, page, pageSize: 10, categoryCode, status, q }),
    listInstitutionAchievementCategories({ principal }),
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
        />
      }
    />
  )
}
