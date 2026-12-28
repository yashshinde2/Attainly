import { DEFAULT_EXTRACTION_LIMITS, type OcrEngine } from './types'

/**
 * Lazily manages a reusable OCR engine instance per browser session.
 * Never initializes on page load, bounds concurrency to one active job,
 * and disposes idle workers automatically to reclaim memory.
 */
class OcrWorkerManager {
  private engine: OcrEngine | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private activeAbortController: AbortController | null = null
  private idleTimeoutMs = DEFAULT_EXTRACTION_LIMITS.idleWorkerMs

  setIdleTimeout(ms: number): void {
    this.idleTimeoutMs = ms
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleDispose(): void {
    this.clearIdleTimer()
    this.idleTimer = setTimeout(() => {
      void this.dispose()
    }, this.idleTimeoutMs)
  }

  beginOperation(): AbortController {
    if (this.activeAbortController) {
      this.activeAbortController.abort()
    }
    this.clearIdleTimer()
    const controller = new AbortController()
    this.activeAbortController = controller
    return controller
  }

  endOperation(controller: AbortController): void {
    if (this.activeAbortController === controller) {
      this.activeAbortController = null
      if (this.engine) {
        this.scheduleIdleDispose()
      }
    }
  }

  cancelActive(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort()
      this.activeAbortController = null
    }
  }

  async getEngine(): Promise<OcrEngine> {
    this.clearIdleTimer()
    if (!this.engine) {
      const { TesseractOcrEngine } = await import('./tesseract-engine')
      this.engine = new TesseractOcrEngine()
    }
    return this.engine
  }

  async dispose(): Promise<void> {
    this.clearIdleTimer()
    const engine = this.engine
    this.engine = null
    if (engine) {
      await engine.terminate()
    }
  }
}

export const ocrWorkerManager = new OcrWorkerManager()
