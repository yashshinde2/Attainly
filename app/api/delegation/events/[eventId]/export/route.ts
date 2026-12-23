import { NextResponse } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { apiErrorResponse } from '@/lib/server/api-error'
import { getDelegatedEventAggregateExportCsv } from '@/lib/server/services/delegated-access'

export async function GET(
  _req: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { eventId } = await context.params
    const csv = await getDelegatedEventAggregateExportCsv(principal, eventId)
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="event-${eventId.replace(/[^a-zA-Z0-9_-]/g, '')}-summary.csv"`,
        'Cache-Control': 'no-store, private',
      },
    })
  } catch (err) {
    return apiErrorResponse(err, 'Unable to export event summary.')
  }
}
