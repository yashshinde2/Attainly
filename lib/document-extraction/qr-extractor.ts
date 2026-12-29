import { validateVerificationUrl } from './field-validators'

interface BarcodeResult {
  rawValue?: string
}

interface BarcodeDetectorLike {
  detect(source: HTMLCanvasElement | ImageBitmap): Promise<BarcodeResult[]>
}

type BarcodeDetectorCtor = new (options: { formats: string[] }) => BarcodeDetectorLike

/**
 * Lightweight, zero-dependency, strictly local browser QR decoder using the
 * native BarcodeDetector API when supported by the runtime.
 * Never makes external requests and never navigates to decoded URLs.
 */
export async function detectQrVerificationUrl(
  canvas: HTMLCanvasElement,
): Promise<string | undefined> {
  if (typeof window === 'undefined') return undefined
  const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector
  if (typeof Ctor !== 'function') return undefined

  try {
    const detector = new Ctor({ formats: ['qr_code'] })
    const codes = await detector.detect(canvas)
    for (const code of codes) {
      const raw = code?.rawValue?.trim()
      if (!raw || !/^https?:\/\//i.test(raw)) continue
      const valid = validateVerificationUrl(raw)
      if (valid) return valid
    }
  } catch {
    // Graceful no-op when BarcodeDetector rejects or is unsupported on the device
  }
  return undefined
}
