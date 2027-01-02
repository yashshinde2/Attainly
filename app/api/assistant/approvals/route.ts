import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import {
  getAssistantServiceConfig,
  resolveTrustedAssistantPrincipal,
} from '@/lib/server/assistant-gateway'

export const dynamic = 'force-dynamic'

// Strict schema: rejects any client-supplied identity, role, permissions, or scope overrides!
const approvalRequestSchema = z
  .object({
    conversationId: z.string().trim().min(1).max(128),
    actionId: z.string().trim().min(1).max(128),
    decision: z.enum(['confirm', 'reject']),
    argumentsDigest: z.string().trim().max(128).optional(),
  })
  .strict()

/**
 * Authenticated Next.js gateway for confirming or rejecting a human-in-the-loop approval.
 * Always derives user identity, institution ID, role, and department scope server-side.
 */
export async function POST(req: NextRequest) {
  let principal
  try {
    principal = await resolveTrustedAssistantPrincipal()
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const cfg = getAssistantServiceConfig()
  if (!cfg.configured) {
    return NextResponse.json({ error: 'Attainly AI is unavailable.' }, { status: 503 })
  }

  let rawBody: unknown
  try {
    rawBody = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const parsed = approvalRequestSchema.safeParse(rawBody)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid approval payload. Unexpected or missing fields were rejected.' },
      { status: 400 },
    )
  }

  try {
    const upstream = await fetch(`${cfg.baseUrl}/assistant/approvals/resolve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        principal,
        conversation_id: parsed.data.conversationId,
        action_id: parsed.data.actionId,
        decision: parsed.data.decision,
        arguments_digest: parsed.data.argumentsDigest,
      }),
      cache: 'no-store',
    })
    const data = await upstream.json().catch(() => ({ ok: false, error: 'Invalid upstream response' }))
    return NextResponse.json(data, { status: upstream.status })
  } catch {
    return NextResponse.json({ ok: false, error: 'Unable to reach Attainly AI service.' }, { status: 503 })
  }
}
