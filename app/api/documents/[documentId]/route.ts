import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { deleteSingleDocumentForPrincipal } from '@/lib/server/services/document-deletion'

export const dynamic = 'force-dynamic'

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ documentId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { documentId } = await context.params
    if (!documentId?.trim()) {
      return NextResponse.json({ error: 'Missing document ID.' }, { status: 400 })
    }

    const result = await deleteSingleDocumentForPrincipal(principal, documentId.trim())
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, linkedRecord: result.linkedRecord },
        { status: result.status },
      )
    }

    return NextResponse.json(
      { deleted: true, documentId: result.documentId, warning: result.warning },
      { status: 200 },
    )
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
    }
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: 'You do not have permission to delete this document.' }, { status: 403 })
    }
    console.error('[documents.delete.route]', { name: error instanceof Error ? error.name : 'Error' })
    return NextResponse.json({ error: 'Unable to delete document.' }, { status: 500 })
  }
}
