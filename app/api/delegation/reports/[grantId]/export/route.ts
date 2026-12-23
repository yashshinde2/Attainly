import { NextResponse } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { apiErrorResponse } from '@/lib/server/api-error'
import { getDelegatedDepartmentReportCsv } from '@/lib/server/services/delegated-access'

export async function GET(
  _req: Request,
  context: { params: Promise<{ grantId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { grantId } = await context.params
    const csv = await getDelegatedDepartmentReportCsv(principal, grantId)
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="department-report-${grantId.replace(/[^a-zA-Z0-9_-]/g, '')}.csv"`,
        'Cache-Control': 'no-store, private',
      },
    })
  } catch (err) {
    return apiErrorResponse(err, 'Unable to export department report.')
  }
}
