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
 * Authenticated Next.js streaming gateway to FastAPI `/assistant/orchestrate/stream`.
 * Never trusts client-supplied user ID, institution ID, role, or permissions.
 * Streams SSE directly without buffering.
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
    return NextResponse.json(
      { error: 'Attainly AI is currently disabled or unavailable.' },
      { status: 503 },
    )
  }

  let body: {
    conversationId?: unknown
    message?: unknown
    resetConversation?: unknown
    clearFilters?: unknown
  }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const message = typeof body.message === 'string' ? body.message.trim() : ''
  const conversationId =
    typeof body.conversationId === 'string' && body.conversationId.trim()
      ? body.conversationId.trim().slice(0, 128)
      : 'default'

  if (!message || message.length > 4000) {
    return NextResponse.json({ error: 'Message must be between 1 and 4000 characters.' }, { status: 400 })
  }

  const outboundPayload = {
    principal: {
      user_id: ctx.principal.userId,
      institution_id: ctx.principal.institutionId,
      role_key: mapRoleKey(ctx.roleLabel, ctx.principal.permissions),
      permissions: ctx.principal.permissions,
    },
    conversation_id: conversationId,
    message,
    reset_conversation: Boolean(body.resetConversation),
    clear_filters: Boolean(body.clearFilters),
  }

  const controller = new AbortController()
  req.signal.addEventListener('abort', () => controller.abort())
  const timer = setTimeout(() => controller.abort(), 180_000)

  try {
    const upstream = await fetch(`${cfg.baseUrl}/assistant/orchestrate/stream`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(outboundPayload),
      signal: controller.signal,
      cache: 'no-store',
    })

    if (!upstream.ok || !upstream.body) {
      clearTimeout(timer)
      return NextResponse.json(
        { error: 'Attainly AI service could not process your request right now.' },
        { status: upstream.status === 429 ? 429 : 503 },
      )
    }

    const stream = new ReadableStream({
      async start(streamController) {
        const reader = upstream.body!.getReader()
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            streamController.enqueue(value)
          }
        } catch {
          // Client aborted or upstream disconnected
        } finally {
          clearTimeout(timer)
          try {
            reader.releaseLock()
          } catch {}
          try {
            streamController.close()
          } catch {}
        }
      },
      cancel() {
        clearTimeout(timer)
        controller.abort()
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    })
  } catch {
    clearTimeout(timer)
    return NextResponse.json(
      { error: 'Attainly AI is temporarily unreachable. Please try again.' },
      { status: 503 },
    )
  }
}
