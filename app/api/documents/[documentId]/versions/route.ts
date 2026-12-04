import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { apiErrorResponse } from '@/lib/server/api-error'
import { VercelBlobDocumentStorage } from '@/lib/server/repositories/blob-document-storage'
import {
  listDocumentVersions,
  replaceDocumentWithNewVersion,
} from '@/lib/server/services/document-intelligence'

const storage = new VercelBlobDocumentStorage()

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ documentId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { documentId } = await context.params
    const versions = await listDocumentVersions(principal, documentId)
    return NextResponse.json({ versions }, { status: 200 })
  } catch (error) {
    return apiErrorResponse(error, 'Failed to load document versions.')
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ documentId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { documentId } = await context.params
    const formData = await request.formData()
    const file = formData.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Choose a replacement document to upload.' }, { status: 400 })
    }

    const result = await replaceDocumentWithNewVersion({
      principal,
      documentId,
      file,
      storage,
    })

    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    return apiErrorResponse(error, 'Failed to replace document.')
  }
}
