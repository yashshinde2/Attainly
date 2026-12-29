export type ExtractionLanguageMode = 'eng' | 'eng+mar' | 'eng+hin'

export type ExtractionMethod = 'digital-pdf' | 'ocr-pdf' | 'mixed-pdf' | 'ocr-image'

export type ExtractionStage =
  | 'idle'
  | 'preparing'
  | 'reading-pdf'
  | 'loading-engine'
  | 'recognizing-text'
  | 'identifying-fields'
  | 'ready'
  | 'cancelled'
  | 'error'

export type ExtractedFieldState = 'extracted' | 'needs-review' | 'manual'

export type FieldOrigin =
  | 'empty'
  | 'auto-extracted'
  | 'manual'
  | 'manual-corrected'
  | 'accepted-suggestion'

export interface ExtractionLimits {
  maxFileBytes: number
  maxPdfPages: number
  maxImagePixelArea: number
  maxImageDimension: number
  minDigitalTextChars: number
  timeoutMs: number
  idleWorkerMs: number
}

export const DEFAULT_EXTRACTION_LIMITS: ExtractionLimits = {
  maxFileBytes: 10 * 1024 * 1024,
  maxPdfPages: 5,
  maxImagePixelArea: 12_000_000,
  maxImageDimension: 2400,
  minDigitalTextChars: 35,
  timeoutMs: 90_000,
  idleWorkerMs: 60_000,
}

export const SUPPORTED_EXTRACTION_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
])

export interface ExtractionRegion {
  text: string
  x: number
  y: number
  width: number
  height: number
  confidence?: number
}

export interface ExtractedPage {
  pageNumber: number
  text: string
  method: 'digital' | 'ocr'
  confidence?: number
  regions?: ExtractionRegion[]
  /** Clickable hyperlink URLs extracted from PDF annotations (when available). */
  links?: string[]
  /** Verification URLs decoded locally from QR codes (distinct from PDF links and OCR text). */
  qrLinks?: string[]
  durationMs: number
}

export interface DocumentExtractionResult {
  text: string
  pages: ExtractedPage[]
  method: ExtractionMethod
  language: ExtractionLanguageMode
  confidence?: number
  durationMs: number
  warnings: string[]
  mimeType: string
  fileName: string
  totalPages: number
  processedPages: number
  truncatedPages: boolean
}

export interface ExtractionProgressEvent {
  stage: ExtractionStage
  message: string
  currentPage?: number
  totalPages?: number
  /** Only set when the underlying step exposes a real measurable ratio (0..1). */
  ratio?: number
}

export interface ExtractedFieldCandidate<T = string> {
  value: T
  state: ExtractedFieldState
  source: string
  confidence?: number
  warning?: string
  rawMatch?: string
  /** Source OCR bounding box coordinates (when available) for visual verification. */
  region?: ExtractionRegion
  /** Multiple candidate values when ambiguous/conflicting matches exist. */
  candidates?: string[]
  /** True when the value originated from raster OCR rather than exact embedded PDF text. */
  fromRasterOcr?: boolean
}

export interface CertificationExtractionCandidates {
  name?: ExtractedFieldCandidate<string>
  issuer?: ExtractedFieldCandidate<string>
  credentialId?: ExtractedFieldCandidate<string>
  credentialUrl?: ExtractedFieldCandidate<string>
  issuedAt?: ExtractedFieldCandidate<string>
  expiresAt?: ExtractedFieldCandidate<string>
  duration?: ExtractedFieldCandidate<string>
  skillsEarned?: ExtractedFieldCandidate<string[]>
  recipientName?: ExtractedFieldCandidate<string>
  warnings: string[]
}

export interface CertificationExtractionOutput {
  document: DocumentExtractionResult
  fields: CertificationExtractionCandidates
  processingMs: number
}

export interface OcrRecognizeInput {
  image: HTMLCanvasElement | Blob | ImageData
  language: ExtractionLanguageMode
  signal?: AbortSignal
  onProgress?: (ratio: number, status: string) => void
}

export interface OcrRecognizeResult {
  text: string
  confidence?: number
  regions?: ExtractionRegion[]
  durationMs: number
}

export interface OcrEngine {
  readonly id: string
  recognize(input: OcrRecognizeInput): Promise<OcrRecognizeResult>
  disposeIdle?(): Promise<void>
  terminate(): Promise<void>
}

export class ExtractionCancelledError extends Error {
  constructor(message = 'Document extraction was cancelled.') {
    super(message)
    this.name = 'ExtractionCancelledError'
  }
}

export class ExtractionValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExtractionValidationError'
  }
}

export const LANGUAGE_MODE_LABELS: Record<ExtractionLanguageMode, string> = {
  eng: 'English',
  'eng+mar': 'English + Marathi',
  'eng+hin': 'English + Hindi',
}

export const STAGE_LABELS: Record<ExtractionStage, string> = {
  idle: 'Ready',
  preparing: 'Preparing document',
  'reading-pdf': 'Reading PDF',
  'loading-engine': 'Loading recognition engine',
  'recognizing-text': 'Recognizing text',
  'identifying-fields': 'Identifying certificate details',
  ready: 'Ready for review',
  cancelled: 'Cancelled',
  error: 'Unable to read document',
}
