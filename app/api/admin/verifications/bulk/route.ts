import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { apiErrorResponse, ClientError } from '@/lib/server/api-error'
import { invalidateInstitutionOverviewCache } from '@/lib/server/overview-cache'
import {
  applyReviewerAssignmentRules,
  bulkDecideVerifications,
  type BulkVerificationItemInput,
} from '@/lib/server/services/verification'

function isValidBulkItem(item: unknown): item is BulkVerificationItemInput {
  if (!item || typeof item !== 'object') return false
  const rec = item as Record<string, unknown>
  return (
    typeof rec.itemType === 'string' &&
    rec.itemType.trim().length > 0 &&
    typeof rec.itemId === 'string' &&
    rec.itemId.trim().length > 0 &&
    typeof rec.expectedVersion === 'number' &&
    Number.isInteger(rec.expectedVersion) &&
    rec.expectedVersion >= 0
  )
}

export async function POST(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const raw = (await request.json()) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ClientError('Invalid bulk verification request body.', 400)
    }

    const body = raw as {
      action?: unknown
      items?: unknown
      decision?: unknown
      rejectionReason?: unknown
    }

    if (body.action === 'auto_assign') {
      const result = await applyReviewerAssignmentRules(principal)
      return NextResponse.json(result, { status: 200 })
    }

    if (body.action !== 'decide') {
      throw new ClientError('A recognized bulk verification action ("decide" or "auto_assign") is required.', 400)
    }

    if (body.decision !== 'VERIFIED' && body.decision !== 'REJECTED') {
      throw new ClientError('A valid bulk verification decision ("VERIFIED" or "REJECTED") is required.', 400)
    }

    if (!Array.isArray(body.items) || body.items.length === 0 || !body.items.every(isValidBulkItem)) {
      throw new ClientError('Bulk verification items must be a non-empty array of valid items.', 400)
    }

    if (body.rejectionReason !== undefined && body.rejectionReason !== null && typeof body.rejectionReason !== 'string') {
      throw new ClientError('Rejection reason must be a string.', 400)
    }

    const result = await bulkDecideVerifications({
      principal,
      items: body.items,
      decision: body.decision,
      rejectionReason: body.rejectionReason ?? null,
    })
    if (result.succeededCount > 0) {
      invalidateInstitutionOverviewCache(principal.institutionId)
      revalidatePath('/admin')
      revalidatePath('/admin/verifications')
      revalidatePath('/faculty')
      revalidatePath('/student')
    }
    return NextResponse.json(result, { status: 200 })
  } catch (error) {
    return apiErrorResponse(error, 'Bulk verification action failed.')
  }
}
