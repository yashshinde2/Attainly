import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { deleteSingleDocumentForPrincipal } from '@/lib/server/services/document-deletion'

export const dynamic = 'force-dynamic'

const bulkDeleteSchema = z.object({
  documentIds: z.array(z.string().min(1).max(120)).min(1).max(50),
})

export async function POST(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const body = await request.json().catch(() => null)
    const parsed = bulkDeleteSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Select between 1 and 50 valid documents.' }, { status: 400 })
    }

    const uniqueIds = Array.from(new Set(parsed.data.documentIds))
    const deletedIds: string[] = []
    const skipped: Array<{ id: string; originalFilename: string; reason: string; linkedRecord?: string }> = []

    for (const id of uniqueIds) {
      const res = await deleteSingleDocumentForPrincipal(principal, id)
      if (res.ok) {
        deletedIds.push(res.documentId)
      } else {
        skipped.push({
          id,
          originalFilename: res.originalFilename || id,
          reason: res.error || 'Could not delete document.',
          linkedRecord: res.linkedRecord,
        })
      }
    }

    const parts: string[] = []
    if (deletedIds.length > 0) {
      parts.push(`${deletedIds.length} document${deletedIds.length === 1 ? '' : 's'} deleted successfully.`)
    }
    if (skipped.length > 0) {
      parts.push(
        `${skipped.length} document${skipped.length === 1 ? '' : 's'} retained because they are protected or attached.`,
      )
    }

    return NextResponse.json(
      {
        deletedIds,
        skipped,
        summary: parts.join(' '),
      },
      { status: deletedIds.length > 0 ? 200 : 409 },
    )
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
    }
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: 'You do not have permission to delete documents.' }, { status: 403 })
    }
    console.error('[documents.bulk-delete]', { name: error instanceof Error ? error.name : 'Error' })
    return NextResponse.json({ error: 'Unable to delete selected documents.' }, { status: 500 })
  }
}
