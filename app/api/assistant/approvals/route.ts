import { NextRequest, NextResponse } from 'next/server'
import { getCurrentPrincipalWithShellContext } from '@/lib/server/current-principal'

export const dynamic = 'force-dynamic'

function getConfig() {
  const enabled = process.env.ATTAINLY_ASSISTANT_ENABLED === 'true'
  const baseUrl = (process.env.ATTAINLY_AI_BASE_URL ?? '').trim().replace(/\/+$/, '')
  const token = (process.env.ATTAINLY_AI_SERVICE_TOKEN ?? '').trim()
  return { enabled, baseUrl, token, configured: enabled && Boolean(baseUrl) && Boolean(token) }
}

function mapRoleKey(roleLabel: string, permissions: readonly string[]): 'STUDENT' | 'FACULTY' | 'COORDINATOR' | 'INSTITUTION_ADMIN' {
  const label = roleLabel.toLowerCase()
  if (label.includes('admin') || permissions.includes('institution:manage')) return 'INSTITUTION_ADMIN'
  if (label.includes('coordinator')) return 'COORDINATOR'
  if (label.includes('faculty') || label.includes('professor') || label.includes('teacher')) return 'FACULTY'
  return 'STUDENT'
}

/**
 * Authenticated Next.js gateway for confirming or rejecting a human-in-the-loop approval.
 * Always derives user identity, institution ID, and role from the verified session.
 */
export async function POST(req: NextRequest) {
  let ctx
  try {
    ctx = await getCurrentPrincipalWithShellContext()
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const cfg = getConfig()
  if (!cfg.configured) {
    return NextResponse.json({ error: 'Attainly AI is unavailable.' }, { status: 503 })
  }

  let body: {
    conversationId?: unknown
    actionId?: unknown
    decision?: unknown
    argumentsDigest?: unknown
  }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : ''
  const actionId = typeof body.actionId === 'string' ? body.actionId.trim() : ''
  const decision = body.decision === 'confirm' ? 'confirm' : body.decision === 'reject' ? 'reject' : null
  if (!conversationId || !actionId || !decision) {
    return NextResponse.json({ error: 'Missing required approval parameters.' }, { status: 400 })
  }

  try {
    const upstream = await fetch(`${cfg.baseUrl}/assistant/approvals/resolve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        principal: {
          user_id: ctx.principal.userId,
          institution_id: ctx.principal.institutionId,
          role_key: mapRoleKey(ctx.roleLabel, ctx.principal.permissions),
          permissions: ctx.principal.permissions,
        },
        conversation_id: conversationId,
        action_id: actionId,
        decision,
        arguments_digest: typeof body.argumentsDigest === 'string' ? body.argumentsDigest : undefined,
      }),
      cache: 'no-store',
    })
    const data = await upstream.json().catch(() => ({ ok: false, error: 'Invalid upstream response' }))
    return NextResponse.json(data, { status: upstream.status })
  } catch {
    return NextResponse.json({ ok: false, error: 'Unable to reach Attainly AI service.' }, { status: 503 })
  }
}
