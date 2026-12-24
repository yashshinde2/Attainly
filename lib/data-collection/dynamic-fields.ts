import { z } from 'zod'

export const DYNAMIC_FIELD_TYPES = [
  'SHORT_TEXT',
  'LONG_TEXT',
  'NUMBER',
  'DATE',
  'SINGLE_SELECT',
  'MULTI_SELECT',
  'BOOLEAN',
  'URL',
  'DOCUMENT',
  'PORTFOLIO_RECORD',
] as const

export type DynamicFieldType = (typeof DYNAMIC_FIELD_TYPES)[number]

export const conditionalRuleSchema = z.object({
  fieldKey: z.string().trim().min(1).max(64),
  operator: z.enum(['eq', 'neq', 'in', 'truthy']),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
})

export type ConditionalRule = z.infer<typeof conditionalRuleSchema>

export const dynamicFieldDefSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/, 'Field key must be alphanumeric/underscore starting with a letter.'),
  label: z.string().trim().min(1).max(120),
  type: z.enum(DYNAMIC_FIELD_TYPES),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
  allowedEntityTypes: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  maxLength: z.number().int().positive().max(5000).optional(),
  visibleWhen: conditionalRuleSchema.optional(),
})

export type DynamicFieldDef = z.infer<typeof dynamicFieldDefSchema>

export const requestDefinitionSchema = z.object({
  version: z.number().int().positive().default(1),
  fields: z.array(dynamicFieldDefSchema).max(40),
})

export type RequestDefinition = z.infer<typeof requestDefinitionSchema>

/**
 * Evaluates a safe declarative visibility rule without eval/scripts/SQL.
 */
export function isFieldVisible(
  field: Pick<DynamicFieldDef, 'visibleWhen'>,
  answers: Record<string, unknown>,
): boolean {
  const rule = field.visibleWhen
  if (!rule) return true
  const actual = answers[rule.fieldKey]
  if (rule.operator === 'truthy') {
    return Boolean(actual) && actual !== 'false' && actual !== ''
  }
  if (rule.operator === 'eq') {
    return actual === rule.value
  }
  if (rule.operator === 'neq') {
    return actual !== rule.value
  }
  if (rule.operator === 'in') {
    if (!Array.isArray(rule.value)) return false
    return typeof actual === 'string' && rule.value.includes(actual)
  }
  return false
}

export interface DynamicValidationResult {
  ok: boolean
  errors: Record<string, string>
  sanitizedAnswers: Record<string, string | number | boolean | string[] | null>
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Validates dynamic request answers strictly server-side against a versioned RequestDefinition.
 * Respects declarative conditional visibility rules (hidden fields are not required).
 */
export function validateDynamicAnswers(
  definition: RequestDefinition,
  rawAnswers: Record<string, unknown>,
): DynamicValidationResult {
  const errors: Record<string, string> = {}
  const sanitizedAnswers: Record<string, string | number | boolean | string[] | null> = {}

  for (const field of definition.fields) {
    if (!isFieldVisible(field, rawAnswers)) continue

    const raw = rawAnswers[field.key]
    const isEmpty =
      raw === undefined ||
      raw === null ||
      (typeof raw === 'string' && raw.trim() === '') ||
      (Array.isArray(raw) && raw.length === 0)

    if (isEmpty) {
      if (field.required) {
        errors[field.key] = `${field.label} is required.`
      } else {
        sanitizedAnswers[field.key] = null
      }
      continue
    }

    switch (field.type) {
      case 'SHORT_TEXT':
      case 'LONG_TEXT': {
        const str = String(raw).trim()
        const limit = field.maxLength ?? (field.type === 'SHORT_TEXT' ? 240 : 4000)
        if (str.length > limit) {
          errors[field.key] = `${field.label} must be at most ${limit} characters.`
        } else {
          sanitizedAnswers[field.key] = str
        }
        break
      }
      case 'NUMBER': {
        const num = typeof raw === 'number' ? raw : Number(String(raw).trim())
        if (!Number.isFinite(num)) {
          errors[field.key] = `${field.label} must be a valid number.`
        } else if (field.min !== undefined && num < field.min) {
          errors[field.key] = `${field.label} must be at least ${field.min}.`
        } else if (field.max !== undefined && num > field.max) {
          errors[field.key] = `${field.label} must be at most ${field.max}.`
        } else {
          sanitizedAnswers[field.key] = num
        }
        break
      }
      case 'DATE': {
        const str = String(raw).trim()
        const d = new Date(str)
        if (Number.isNaN(d.getTime())) {
          errors[field.key] = `${field.label} must be a valid date.`
        } else {
          sanitizedAnswers[field.key] = d.toISOString().slice(0, 10)
        }
        break
      }
      case 'SINGLE_SELECT': {
        const str = String(raw).trim()
        if (field.options && !field.options.includes(str)) {
          errors[field.key] = `${field.label} must be one of the allowed options.`
        } else {
          sanitizedAnswers[field.key] = str
        }
        break
      }
      case 'MULTI_SELECT': {
        const arr = Array.isArray(raw) ? raw.map((v) => String(v).trim()).filter(Boolean) : [String(raw).trim()]
        const unique = [...new Set(arr)]
        if (field.options && unique.some((v) => !field.options!.includes(v))) {
          errors[field.key] = `${field.label} contains an unsupported option.`
        } else {
          sanitizedAnswers[field.key] = unique
        }
        break
      }
      case 'BOOLEAN': {
        if (typeof raw === 'boolean') {
          sanitizedAnswers[field.key] = raw
        } else if (raw === 'true' || raw === 'false') {
          sanitizedAnswers[field.key] = raw === 'true'
        } else {
          errors[field.key] = `${field.label} must be Yes or No.`
        }
        break
      }
      case 'URL': {
        const str = String(raw).trim()
        if (!isSafeHttpUrl(str)) {
          errors[field.key] = `${field.label} must be a valid http:// or https:// URL.`
        } else {
          sanitizedAnswers[field.key] = str
        }
        break
      }
      case 'DOCUMENT':
      case 'PORTFOLIO_RECORD': {
        const str = String(raw).trim()
        if (str.length > 160) {
          errors[field.key] = `${field.label} reference is invalid.`
        } else {
          sanitizedAnswers[field.key] = str
        }
        break
      }
    }
  }

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    sanitizedAnswers,
  }
}
