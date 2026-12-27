export const MAINTENANCE_RETRY_AFTER_SECONDS = 300
export const MAINTENANCE_HEADING = 'We’re improving Attainly.'
export const MAINTENANCE_BODY =
  'Our platform is temporarily unavailable for scheduled maintenance. Please try again shortly.'
export const MAINTENANCE_FULL_MESSAGE = `${MAINTENANCE_HEADING} ${MAINTENANCE_BODY}`

const ALLOWED_EXACT_PATHS = new Set([
  '/api/health',
  '/favicon.ico',
  '/manifest.json',
  '/manifest.webmanifest',
  '/offline.html',
  '/robots.txt',
  '/sw.js',
])

const ALLOWED_PREFIXES = [
  '/_next/static/',
  '/_next/image/',
  '/icons/',
  '/brand/',
  '/images/',
]

export function isMaintenanceModeEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.ATTAINLY_MAINTENANCE_MODE?.trim().toLowerCase() === 'true'
}

export function isMaintenanceAllowedPath(pathname: string): boolean {
  if (ALLOWED_EXACT_PATHS.has(pathname)) return true
  if (ALLOWED_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return true
  return false
}

export function buildMaintenanceHeaders(): Record<string, string> {
  return {
    'Retry-After': String(MAINTENANCE_RETRY_AFTER_SECONDS),
    'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
    Pragma: 'no-cache',
    Expires: '0',
    'X-Attainly-Maintenance': '1',
    'X-Content-Type-Options': 'nosniff',
  }
}

export function renderMaintenanceHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Scheduled Maintenance — Attainly</title>
    <style>
      :root {
        color-scheme: light dark;
        --bg: #f8fafc;
        --card: #ffffff;
        --border: #e2e8f0;
        --fg: #0f172a;
        --muted: #475569;
        --accent: #0f766e;
        --accent-soft: #ccfbf1;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --bg: #0b1120;
          --card: #111827;
          --border: #1e293b;
          --fg: #f8fafc;
          --muted: #cbd5e1;
          --accent: #2dd4bf;
          --accent-soft: rgba(45, 212, 191, 0.14);
        }
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        background: radial-gradient(circle at top, var(--accent-soft), transparent 48%), var(--bg);
        color: var(--fg);
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        line-height: 1.55;
      }
      main {
        width: 100%;
        max-width: 520px;
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 16px;
        padding: 40px 32px;
        text-align: center;
        box-shadow: 0 20px 50px -24px rgba(15, 23, 42, 0.25);
      }
      .mark {
        width: 52px;
        height: 52px;
        margin: 0 auto 20px;
        border-radius: 14px;
        display: grid;
        place-items: center;
        background: var(--accent-soft);
        color: var(--accent);
        font-weight: 800;
        font-size: 22px;
        letter-spacing: -0.02em;
      }
      .badge {
        display: inline-block;
        padding: 4px 12px;
        border-radius: 999px;
        background: var(--accent-soft);
        color: var(--accent);
        font-size: 12px;
        font-weight: 600;
        margin-bottom: 16px;
      }
      h1 {
        margin: 0 0 12px;
        font-size: 26px;
        font-weight: 700;
        letter-spacing: -0.025em;
      }
      p {
        margin: 0 auto 24px;
        max-width: 40ch;
        color: var(--muted);
        font-size: 15px;
      }
      .btn {
        display: inline-block;
        padding: 10px 18px;
        border-radius: 10px;
        background: var(--accent);
        color: #ffffff;
        font-weight: 600;
        font-size: 14px;
        text-decoration: none;
        border: none;
        cursor: pointer;
      }
      @media (prefers-color-scheme: dark) {
        .btn { color: #0b1120; }
      }
      .meta {
        margin-top: 20px;
        font-size: 12px;
        color: var(--muted);
      }
    </style>
  </head>
  <body>
    <main role="main" aria-labelledby="maintenance-title">
      <div class="mark" aria-hidden="true">A</div>
      <div class="badge">Scheduled Maintenance</div>
      <h1 id="maintenance-title">${MAINTENANCE_HEADING}</h1>
      <p>${MAINTENANCE_BODY}</p>
      <a class="btn" href="/">Try Again</a>
      <div class="meta">Attainly Institutional Academic Platform &middot; HTTP 503</div>
    </main>
  </body>
</html>`
}
