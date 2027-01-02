import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import {
  getAssistantServiceConfig,
  resolveTrustedAssistantPrincipal,
} from '@/lib/server/assistant-gateway'

export const dynamic = 'force-dynamic'

// Strict schema: rejects any client-supplied userId, institutionId, role, permissions, or scope!
const streamRequestSchema = z
  .object({
    conversationId: z.string().trim().min(1).max(128).optional(),
    message: z.string().trim().min(1).max(4000),
    resetConversation: z.boolean().optional(),
    clearFilters: z.boolean().optional(),
  })
  .strict()

/**
 * Authenticated Next.js streaming gateway to FastAPI `/assistant/orchestrate/stream`.
 * Never trusts client-supplied user ID, institution ID, role, permissions, or department scope.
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
    return NextResponse.json(
      { error: 'Attainly AI is currently disabled or unavailable.' },
      { status: 503 },
    )
  }

  let rawBody: unknown
  try {
    rawBody = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const parsed = streamRequestSchema.safeParse(rawBody)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid request payload. Unexpected or invalid fields were rejected.' },
      { status: 400 },
    )
  }

  const outboundPayload = {
    principal,
    conversation_id: parsed.data.conversationId || 'default',
    message: parsed.data.message,
    reset_conversation: Boolean(parsed.data.resetConversation),
    clear_filters: Boolean(parsed.data.clearFilters),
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
      const status = upstream.status === 429 ? 429 : 503
      return NextResponse.json(
        {
          error:
            status === 429
              ? 'Too many requests. Please wait a moment and try again.'
              : 'Attainly AI service could not process your request right now.',
        },
        { status, headers: status === 429 ? { 'Retry-After': '10' } : undefined },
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
