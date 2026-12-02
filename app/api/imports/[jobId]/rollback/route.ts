import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { apiErrorResponse } from '@/lib/server/api-error'
import { AuthorizationError } from '@/lib/server/authorization'
import {
  previewImportJobRollback,
  rollbackImportJob,
} from '@/lib/server/services/import-center'

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ jobId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { jobId } = await context.params
    const preview = await previewImportJobRollback({ principal, jobId })
    return NextResponse.json(preview, { status: 200 })
  } catch (error) {
    return apiErrorResponse(error, 'Failed to preview import rollback.')
  }
}

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ jobId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { jobId } = await context.params
    const result = await rollbackImportJob({ principal, jobId })
    return NextResponse.json(result, { status: 200 })
  } catch (error) {
    return apiErrorResponse(error, 'Failed to roll back import job.')
  }
}
