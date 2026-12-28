import type {
  ExtractionLanguageMode,
  OcrEngine,
  OcrRecognizeInput,
  OcrRecognizeResult,
} from './types'

export type { OcrEngine, OcrRecognizeInput, OcrRecognizeResult }

export interface OcrEngineFactory {
  create(options?: { defaultLanguage?: ExtractionLanguageMode }): OcrEngine
}

/**
 * Normalizes whitespace without altering credential-significant characters.
 */
export function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t\u00A0]+/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
