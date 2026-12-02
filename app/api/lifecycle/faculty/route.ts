import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { apiErrorResponse } from '@/lib/server/api-error'
import { AuthorizationError } from '@/lib/server/authorization'
import {
  executeFacultyLifecycleTransition,
  previewFacultyLifecycleTransition,
  type FacultyTransitionParams,
} from '@/lib/server/services/lifecycle'

export async function POST(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const body = (await request.json()) as {
      mode?: 'preview' | 'execute'
    } & FacultyTransitionParams

    if (body.mode === 'execute') {
      const result = await executeFacultyLifecycleTransition(principal, body)
      return NextResponse.json(result, { status: 200 })
    }

    const preview = await previewFacultyLifecycleTransition(principal, body)
    return NextResponse.json({ preview }, { status: 200 })
  } catch (error) {
    return apiErrorResponse(error, 'Faculty lifecycle transition failed.')
  }
}
