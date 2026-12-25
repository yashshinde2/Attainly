/**
 * Authoritative shared event winner classification used across
 * delegated event reports, analytics, dashboards, and exports.
 * Never counts cancelled registrations or plain participation certificates.
 */
export const EVENT_WINNER_POSITION_PATTERN =
  '(1st|2nd|3rd|first|second|third|winner|runner|gold|silver|bronze|rank|top|prize|award|best|champion|merit|finalist)'

const EVENT_WINNER_POSITION_REGEX = new RegExp(EVENT_WINNER_POSITION_PATTERN, 'i')

export function isEventWinnerParticipation(input: {
  registrationStatus: string
  role: string
  position?: string | null
}): boolean {
  if (input.registrationStatus === 'CANCELLED') return false
  if (input.role === 'WINNER') return true
  const pos = input.position?.trim()
  if (!pos) return false
  return EVENT_WINNER_POSITION_REGEX.test(pos)
}
