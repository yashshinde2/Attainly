import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import {
  getAssistantServiceConfig,
  resolveTrustedAssistantPrincipal,
} from '@/lib/server/assistant-gateway'
import {
  executeReadOnlyAssistantTool,
  isRealLocalModeEnabled,
  REAL_READ_ONLY_TOOLS,
} from '@/lib/server/assistant/tool-executor'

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

    const realLocalMode = isRealLocalModeEnabled()
    const stream = new ReadableStream({
      async start(streamController) {
        const reader = upstream.body!.getReader()
        const decoder = new TextDecoder()
        const encoder = new TextEncoder()
        let buffer = ''
        let pendingToolName: string | null = null
        let pendingToolArgs: Record<string, unknown> = {}
        let realOverride: { message: string; components: unknown[] } | null = null

        const emit = (obj: Record<string, unknown>) => {
          streamController.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`))
        }

        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break

            if (!realLocalMode) {
              streamController.enqueue(value)
              continue
            }

            buffer += decoder.decode(value, { stream: true })
            const blocks = buffer.split('\n\n')
            buffer = blocks.pop() ?? ''

            for (const block of blocks) {
              const line = block.split('\n').find((l) => l.startsWith('data:'))
              if (!line) continue
              let ev: Record<string, unknown>
              try {
                ev = JSON.parse(line.slice(5).trim()) as Record<string, unknown>
              } catch {
                continue
              }

              if (ev.type === 'TOOL_CALL_START' && typeof ev.toolCallName === 'string') {
                pendingToolName = ev.toolCallName
                pendingToolArgs = {}
              } else if (ev.type === 'TOOL_CALL_ARGS' && typeof ev.delta === 'string') {
                try {
                  pendingToolArgs = JSON.parse(ev.delta) as Record<string, unknown>
                } catch {
                  pendingToolArgs = {}
                }
              } else if (
                ev.type === 'TOOL_CALL_END' &&
                pendingToolName &&
                REAL_READ_ONLY_TOOLS.has(pendingToolName)
              ) {
                const realRes = await executeReadOnlyAssistantTool(
                  pendingToolName,
                  principal,
                  pendingToolArgs,
                )
                if (realRes.handled) {
                  realOverride = { message: realRes.message, components: realRes.components }
                }
              } else if (ev.type === 'TOOL_CALL_RESULT' && realOverride) {
                emit({ ...ev, result: { components: realOverride.components, source: 'local_postgresql' } })
                continue
              } else if (ev.type === 'TEXT_MESSAGE_CONTENT' && realOverride) {
                emit({ ...ev, delta: realOverride.message })
                continue
              } else if (ev.type === 'CUSTOM' && ev.name === 'ui_components' && realOverride) {
                const val = (ev.value as Record<string, unknown>) ?? {}
                emit({
                  ...ev,
                  value: { ...val, components: realOverride.components, source: 'local_postgresql' },
                })
                continue
              }
              emit(ev)
            }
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
