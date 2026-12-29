import {
  DEFAULT_EXTRACTION_LIMITS,
  ExtractionValidationError,
  type ExtractionLimits,
} from './types'

export interface PreparedCanvasResult {
  canvas: HTMLCanvasElement
  width: number
  height: number
  originalWidth: number
  originalHeight: number
  scaled: boolean
  enhanced: boolean
  cleanup: () => void
}

function createTempCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  return canvas
}

export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return
  try {
    const ctx = canvas.getContext('2d')
    ctx?.clearRect(0, 0, canvas.width, canvas.height)
    canvas.width = 0
    canvas.height = 0
  } catch {
    // Ignore cleanup errors during teardown
  }
}

/**
 * Computes bounded target dimensions respecting both max dimension and max pixel area
 * while preserving readable details (never upscales small images beyond 1x).
 */
export function computeBoundedImageDimensions(
  width: number,
  height: number,
  limits: Pick<ExtractionLimits, 'maxImageDimension' | 'maxImagePixelArea'> = DEFAULT_EXTRACTION_LIMITS,
): { width: number; height: number; scaled: boolean } {
  let scale = 1
  const maxDim = Math.max(width, height)
  if (maxDim > limits.maxImageDimension) {
    scale = Math.min(scale, limits.maxImageDimension / maxDim)
  }
  const area = width * height
  if (area > limits.maxImagePixelArea) {
    scale = Math.min(scale, Math.sqrt(limits.maxImagePixelArea / area))
  }
  const outW = Math.max(1, Math.round(width * scale))
  const outH = Math.max(1, Math.round(height * scale))
  return {
    width: outW,
    height: outH,
    scaled: scale < 0.999,
  }
}

/**
 * Applies selective grayscale and mild contrast stretch ONLY when the image
 * exhibits low contrast or significant color tint. Modifies only the temporary canvas.
 */
/**
 * Applies grayscale and contrast stretch to a canvas in place.
 * When `forceStrong` is false, enhances ONLY when the image exhibits narrow
 * contrast or washed-out/dark exposure. Bounded to 6,000,000 pixels.
 */
export function enhanceCanvasContrast(canvas: HTMLCanvasElement, forceStrong = false): boolean {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return false

  const { width, height } = canvas
  if (width * height > 6_000_000) {
    // Skip pixel pass on very large canvases on mobile browsers
    return false
  }

  const imageData = ctx.getImageData(0, 0, width, height)
  const data = imageData.data
  const sampleStep = Math.max(1, Math.floor((width * height) / 25_000))

  let minLum = 255
  let maxLum = 0
  let sumLum = 0
  let count = 0
  const histogram = new Uint32Array(256)

  for (let p = 0; p < data.length; p += 4 * sampleStep) {
    const lum = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2])
    if (lum < minLum) minLum = lum
    if (lum > maxLum) maxLum = lum
    sumLum += lum
    histogram[Math.max(0, Math.min(255, lum))] += 1
    count += 1
  }

  if (count === 0) return false
  const spread = maxLum - minLum
  const avgLum = sumLum / count
  // Only enhance automatically when contrast is narrow or overall exposure is dark/washed out
  const needsEnhancement = forceStrong || spread < 150 || avgLum < 120 || avgLum > 235
  if (!needsEnhancement) return false

  let low = Math.max(0, minLum)
  let high = Math.max(low + 1, maxLum)

  if (forceStrong) {
    // Robust 1st-99th percentile stretch ignores isolated border noise
    const lowTarget = Math.max(1, Math.floor(count * 0.01))
    const highTarget = Math.max(lowTarget + 1, Math.floor(count * 0.99))
    let acc = 0
    for (let v = 0; v < 256; v += 1) {
      acc += histogram[v]
      if (acc >= lowTarget) {
        low = v
        break
      }
    }
    acc = 0
    for (let v = 0; v < 256; v += 1) {
      acc += histogram[v]
      if (acc >= highTarget) {
        high = Math.max(low + 1, v)
        break
      }
    }
  }

  const gain = 255 / (high - low)

  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    const stretched = Math.max(0, Math.min(255, (lum - low) * gain))
    data[i] = stretched
    data[i + 1] = stretched
    data[i + 2] = stretched
  }

  ctx.putImageData(imageData, 0, 0)
  return true
}

/**
 * Loads an image File into a temporary canvas respecting EXIF orientation,
 * safe pixel limits, and selective grayscale/contrast enhancement.
 * Never modifies the original File.
 */
export async function prepareImageForOcr(
  file: File,
  limits: ExtractionLimits = DEFAULT_EXTRACTION_LIMITS,
  options?: { enhanceScan?: boolean },
): Promise<PreparedCanvasResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new ExtractionValidationError('Image processing is only available in the browser.')
  }

  let bitmap: ImageBitmap | null = null
  let objectUrl: string | null = null
  let imgEl: HTMLImageElement | null = null

  try {
    let origW = 0
    let origH = 0

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
        origW = bitmap.width
        origH = bitmap.height
      } catch {
        bitmap = null
      }
    }

    if (!bitmap) {
      objectUrl = URL.createObjectURL(file)
      imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image()
        img.onload = () => resolve(img)
        img.onerror = () => reject(new ExtractionValidationError('Unable to decode the selected image file.'))
        img.src = objectUrl!
      })
      origW = imgEl.naturalWidth
      origH = imgEl.naturalHeight
    }

    if (origW < 1 || origH < 1) {
      throw new ExtractionValidationError('The selected image has invalid dimensions.')
    }

    const enhanceScan = Boolean(options?.enhanceScan)
    const bounded = computeBoundedImageDimensions(origW, origH, limits)
    let targetW = bounded.width
    let targetH = bounded.height
    if (enhanceScan && !bounded.scaled && Math.max(origW, origH) < 1600) {
      const upscale = Math.min(1.5, limits.maxImageDimension / Math.max(origW, origH))
      targetW = Math.max(1, Math.round(origW * upscale))
      targetH = Math.max(1, Math.round(origH * upscale))
    }
    const canvas = createTempCanvas(targetW, targetH)
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      releaseCanvas(canvas)
      throw new ExtractionValidationError('Canvas rendering is unavailable in this browser.')
    }

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, targetW, targetH)

    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, targetW, targetH)
    } else if (imgEl) {
      ctx.drawImage(imgEl, 0, 0, targetW, targetH)
    }

    const enhanced = enhanceCanvasContrast(canvas, enhanceScan)

    return {
      canvas,
      width: targetW,
      height: targetH,
      originalWidth: origW,
      originalHeight: origH,
      scaled: bounded.scaled,
      enhanced,
      cleanup: () => releaseCanvas(canvas),
    }
  } finally {
    if (bitmap) bitmap.close()
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  }
}
