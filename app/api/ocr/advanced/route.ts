import { NextRequest, NextResponse } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'

const ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
])
const MAX_FILE_BYTES = 10 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 60_000

function getAiConfig() {
  const enabled = process.env.ATTAINLY_AI_ENABLED === 'true'
  const baseUrl = (process.env.ATTAINLY_AI_BASE_URL ?? '').trim().replace(/\/+$/, '')
  const token = (process.env.ATTAINLY_AI_SERVICE_TOKEN ?? '').trim()
  return { enabled, baseUrl, token, configured: enabled && Boolean(baseUrl) && Boolean(token) }
}

/**
 * Authenticated server-side proxy to the optional local/self-hosted PaddleOCR-VL-1.8 service.
 * Never exposes service credentials to the browser, never hardcodes localhost, and fails
 * gracefully (503) so standard browser OCR stays fully functional.
 */
export async function POST(req: NextRequest) {
  const principal = await getCurrentPrincipal()
  if (!principal?.userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const cfg = getAiConfig()
  if (!cfg.configured) {
    return NextResponse.json(
      {
        available: false,
        error: 'Advanced scan is not configured right now. Standard browser scan remains active.',
      },
      { status: 503 },
    )
  }

  let formData: FormData
  try {
    formData = await req.formData()
  } catch {
    return NextResponse.json({ error: 'Invalid upload payload.' }, { status: 400 })
  }

  const entry = formData.get('file')
  if (!(entry instanceof File) || entry.size < 1) {
    return NextResponse.json({ error: 'No file provided.' }, { status: 400 })
  }
  if (entry.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: 'File exceeds the 10 MB limit.' }, { status: 413 })
  }
  if (!ALLOWED_MIMES.has(entry.type)) {
    return NextResponse.json({ error: 'Unsupported file type.' }, { status: 415 })
  }

  const outbound = new FormData()
  outbound.append('file', entry, entry.name)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const upstream = await fetch(`${cfg.baseUrl}/extract`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}` },
      body: outbound,
      signal: controller.signal,
      cache: 'no-store',
    })

    if (!upstream.ok) {
      const status = upstream.status === 429 ? 429 : 503
      return NextResponse.json(
        {
          available: status !== 503,
          error:
            status === 429
              ? 'Advanced scan is busy with another document. Please try again shortly.'
              : 'Advanced scan service is currently unavailable. Standard browser scan remains active.',
        },
        { status },
      )
    }

    const data = (await upstream.json()) as {
      model: string
      text: string
      duration_ms: number
      truncated: boolean
      pages: Array<{ page_number: number; text: string; truncated: boolean }>
    }

    return NextResponse.json({
      available: true,
      model: data.model,
      text: data.text,
      durationMs: data.duration_ms,
      truncated: data.truncated,
      pages: data.pages,
    })
  } catch {
    return NextResponse.json(
      {
        available: false,
        error: 'Advanced scan service could not be reached. Standard browser scan remains active.',
      },
      { status: 503 },
    )
  } finally {
    clearTimeout(timer)
  }
}
