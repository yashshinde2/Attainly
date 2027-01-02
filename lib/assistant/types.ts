/**
 * Shared client/server types for Attainly AI Assistant (Sprint 9.7.1).
 * Mirrors ai-service/app/assistant/decision_schemas.py without exposing internals.
 */

export type AssistantRole = 'STUDENT' | 'FACULTY' | 'COORDINATOR' | 'INSTITUTION_ADMIN'

export const ALLOWED_APP_ROUTES = new Set<string>([
  '/student',
  '/student/achievements',
  '/student/certifications',
  '/student/documents',
  '/student/resume',
  '/faculty',
  '/faculty/research',
  '/faculty/development',
  '/faculty/cv',
  '/admin',
  '/admin/verifications',
  '/admin/events',
  '/admin/reports',
  '/admin/inspections',
  '/admin/students',
  '/admin/faculty',
])

export function isAllowedAppRoute(route: string): boolean {
  if (!route || typeof route !== 'string') return false
  if (!route.startsWith('/') || route.startsWith('//')) return false
  return ALLOWED_APP_ROUTES.has(route)
}

export function isAssistantEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ASSISTANT_ENABLED === 'true'
}

export type AssistantDataMode = 'DISABLED' | 'SYNTHETIC' | 'REAL_LOCAL'

export function getAssistantDataMode(): AssistantDataMode {
  if (!isAssistantEnabled()) return 'DISABLED'
  const raw = (process.env.NEXT_PUBLIC_ASSISTANT_DATA_MODE ?? 'synthetic').trim().toLowerCase()
  if (raw === 'real_local') return 'REAL_LOCAL'
  return 'SYNTHETIC'
}

export function getAssistantDataModeLabel(): string {
  const mode = getAssistantDataMode()
  if (mode === 'REAL_LOCAL') return 'Local workspace · Test database'
  if (mode === 'SYNTHETIC') return 'Demo mode · Sample data'
  return 'Assistant unavailable'
}

export interface KpiItem {
  label: string
  value: string | number
  hint?: string | null
}

export interface ChartPoint {
  label: string
  value: number
}

export interface ApprovalCardData {
  type: 'approval_card'
  action_id: string
  tool: string
  title: string
  summary: string
  arguments: Record<string, unknown>
  arguments_digest?: string
  status:
    | 'PROPOSED'
    | 'AWAITING_CONFIRMATION'
    | 'CONFIRMED'
    | 'REJECTED'
    | 'EXPIRED'
    | 'EXECUTED'
    | 'FAILED'
  expires_at: string
  synthetic?: boolean
}

export type UIComponent =
  | { type: 'text'; content: string }
  | { type: 'kpi_summary'; title: string; items: KpiItem[] }
  | { type: 'data_table'; title: string; columns: string[]; rows: Array<Record<string, unknown>>; synthetic?: boolean }
  | { type: 'bar_chart'; title: string; data: ChartPoint[] }
  | { type: 'line_chart'; title: string; data: ChartPoint[] }
  | { type: 'pie_chart'; title: string; data: ChartPoint[] }
  | {
      type: 'report_preview'
      title: string
      academic_year?: string | null
      department?: string | null
      format: 'pdf' | 'xlsx' | 'csv' | 'zip'
      row_count: number
      summary: string
      synthetic?: boolean
    }
  | { type: 'download_ref'; ref_id: string; filename: string; format: 'pdf' | 'xlsx' | 'csv' | 'zip'; synthetic?: boolean }
  | { type: 'evidence_list'; title: string; items: Array<{ id: string; title: string; status: string }>; synthetic?: boolean }
  | { type: 'clarification_options'; question: string; options: string[] }
  | ApprovalCardData
  | { type: 'navigation_action'; label: string; route: string }
  | { type: 'empty_state'; title: string; description: string }
  | { type: 'error'; code: string; message: string }

export interface AssistantMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  components?: UIComponent[]
  action?: string
  progressStage?: string | null
  error?: boolean
  createdAt: number
  timingsMs?: Record<string, number>
}

export interface AssistantConversation {
  id: string
  title: string
  messages: AssistantMessage[]
  updatedAt: number
}

export interface AgUiEvent {
  type:
    | 'RUN_STARTED'
    | 'RUN_FINISHED'
    | 'RUN_ERROR'
    | 'TEXT_MESSAGE_START'
    | 'TEXT_MESSAGE_CONTENT'
    | 'TEXT_MESSAGE_END'
    | 'TOOL_CALL_START'
    | 'TOOL_CALL_ARGS'
    | 'TOOL_CALL_END'
    | 'TOOL_CALL_RESULT'
    | 'STATE_SNAPSHOT'
    | 'STATE_DELTA'
    | 'CUSTOM'
  timestamp?: number
  runId?: string
  threadId?: string
  messageId?: string
  delta?: string
  toolCallId?: string
  toolCallName?: string
  name?: string
  value?: Record<string, unknown>
  message?: string
  snapshot?: Record<string, unknown>
}
