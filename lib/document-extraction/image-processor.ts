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
function selectivelyEnhanceContrast(canvas: HTMLCanvasElement): boolean {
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

  for (let p = 0; p < data.length; p += 4 * sampleStep) {
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
    if (lum < minLum) minLum = lum
    if (lum > maxLum) maxLum = lum
    sumLum += lum
    count += 1
  }

  if (count === 0) return false
  const spread = maxLum - minLum
  const avgLum = sumLum / count
  // Only enhance when contrast is narrow or overall exposure is dark/washed out
  const needsEnhancement = spread < 150 || avgLum < 120 || avgLum > 235
  if (!needsEnhancement) return false

  const low = Math.max(0, minLum)
  const high = Math.max(low + 1, maxLum)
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

    const bounded = computeBoundedImageDimensions(origW, origH, limits)
    const canvas = createTempCanvas(bounded.width, bounded.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      releaseCanvas(canvas)
      throw new ExtractionValidationError('Canvas rendering is unavailable in this browser.')
    }

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, bounded.width, bounded.height)

    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, bounded.width, bounded.height)
    } else if (imgEl) {
      ctx.drawImage(imgEl, 0, 0, bounded.width, bounded.height)
    }

    const enhanced = selectivelyEnhanceContrast(canvas)

    return {
      canvas,
      width: bounded.width,
      height: bounded.height,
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
