import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { apiErrorResponse } from '@/lib/server/api-error'
import { AuthorizationError } from '@/lib/server/authorization'
import { getImportJobStatus } from '@/lib/server/services/import-center'

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ jobId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { jobId } = await context.params
    const job = await getImportJobStatus(principal, jobId)
    return NextResponse.json({ job }, { status: 200 })
  } catch (error) {
    return apiErrorResponse(error, 'Failed to fetch import job.')
  }
}
