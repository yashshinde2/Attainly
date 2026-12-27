'use client'

import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'

/**
 * Generates crisp QR codes 100% locally in the browser using `qrcode`.
 * Never sends credential URLs to any third-party QR service.
 */
export function VerificationQrCode({
  url,
  refCode,
  size = 148,
  showDownloads = true,
}: {
  url: string
  refCode: string
  size?: number
  showDownloads?: boolean
}) {
  const [svgMarkup, setSvgMarkup] = useState<string | null>(null)
  const [pngDataUrl, setPngDataUrl] = useState<string | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let active = true
    async function generate() {
      try {
        const QRCode = await import('qrcode')
        const [svg, png] = await Promise.all([
          QRCode.toString(url, {
            type: 'svg',
            width: size,
            margin: 2,
            color: { dark: '#0f172a', light: '#ffffff' },
            errorCorrectionLevel: 'M',
          }),
          QRCode.toDataURL(url, {
            width: 512,
            margin: 3,
            color: { dark: '#0f172a', light: '#ffffff' },
            errorCorrectionLevel: 'M',
          }),
        ])
        if (!active) return
        setSvgMarkup(svg)
        setPngDataUrl(png)
        setError(false)
      } catch {
        if (active) setError(true)
      }
    }
    void generate()
    return () => {
      active = false
    }
  }, [url, size])

  function downloadBlob(href: string, filename: string) {
    const a = document.createElement('a')
    a.href = href
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  function downloadSvg() {
    if (!svgMarkup) return
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' })
    const objectUrl = URL.createObjectURL(blob)
    downloadBlob(objectUrl, `${refCode}-qr.svg`)
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  }

  if (error) {
    return <p className="text-[11px] text-muted-foreground">QR code unavailable.</p>
  }

  return (
    <div className="flex flex-col items-center gap-2">
      <div
        className="overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm"
        style={{ width: size + 12, height: size + 12 }}
        aria-label={`QR code for verification reference ${refCode}`}
      >
        {pngDataUrl ? (
          <img src={pngDataUrl} alt={`Scan to verify ${refCode}`} width={size} height={size} className="block h-full w-full" />
        ) : (
          <div className="h-full w-full animate-pulse rounded bg-slate-100" />
        )}
      </div>
      {showDownloads && (pngDataUrl || svgMarkup) && (
        <div className="flex items-center gap-1.5 print:hidden">
          {pngDataUrl && (
            <button
              type="button"
              onClick={() => downloadBlob(pngDataUrl, `${refCode}-qr.png`)}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2 py-1 text-[11px] font-medium hover:bg-muted"
            >
              <Download size={11} aria-hidden="true" /> PNG
            </button>
          )}
          {svgMarkup && (
            <button
              type="button"
              onClick={downloadSvg}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2 py-1 text-[11px] font-medium hover:bg-muted"
            >
              <Download size={11} aria-hidden="true" /> SVG
            </button>
          )}
        </div>
      )}
    </div>
  )
}
