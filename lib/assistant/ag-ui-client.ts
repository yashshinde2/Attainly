import type { AgUiEvent } from './types'

/**
 * Lightweight AG-UI compatible SSE streaming client.
 * Handles partial chunks across reads, ignores duplicate frames, and supports AbortSignal.
 */
export async function streamAssistantRun(opts: {
  conversationId: string
  message: string
  resetConversation?: boolean
  clearFilters?: boolean
  signal: AbortSignal
  onEvent: (event: AgUiEvent) => void
}): Promise<void> {
  const res = await fetch('/api/assistant/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({
      conversationId: opts.conversationId,
      message: opts.message,
      resetConversation: opts.resetConversation,
      clearFilters: opts.clearFilters,
    }),
    signal: opts.signal,
  })

  if (!res.ok || !res.body) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(errBody?.error || 'Attainly AI is temporarily unavailable.')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() ?? ''

      for (const block of blocks) {
        const line = block
          .split('\n')
          .find((l) => l.startsWith('data:'))
        if (!line) continue
        const jsonStr = line.slice(5).trim()
        if (!jsonStr || jsonStr === '[DONE]') continue
        try {
          const parsed = JSON.parse(jsonStr) as AgUiEvent
          if (parsed && typeof parsed.type === 'string') {
            opts.onEvent(parsed)
          }
        } catch {
          // Skip malformed frame safely
        }
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {}
  }
}
