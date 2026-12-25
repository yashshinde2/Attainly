'use server'

import { revalidatePath } from 'next/cache'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { sanitizeExplicitClientError } from '@/lib/server/api-error'
import { parseIstDatetimeInput } from '@/lib/date-time'
import {
  createDepartmentReportGrant,
  createEventAccessGrant,
  markDelegatedEventAttendance,
  renewAccessGrant,
  revokeEventAccessGrant,
  searchEligibleDelegationEvents,
  searchEligibleDelegationRecipients,
} from '@/lib/server/services/delegated-access'

export interface DelegatedActionState {
  status: 'idle' | 'success' | 'error'
  message: string
}

function parseRequiredIstDatetime(raw: FormDataEntryValue | null, label: string): Date {
  const parsed = parseIstDatetimeInput(String(raw ?? ''))
  if (!parsed) {
    throw new Error(`Invalid ${label} date/time. Please select a valid IST (Asia/Kolkata) timestamp.`)
  }
  return parsed
}

export async function createEventAccessGrantAction(
  _prev: DelegatedActionState,
  formData: FormData,
): Promise<DelegatedActionState> {
  try {
    const principal = await getCurrentPrincipal()
    const resourceType = String(formData.get('resourceType') ?? 'EVENT')
    const capabilities = formData.getAll('capabilities').map(String).filter(Boolean)
    const validFrom = parseRequiredIstDatetime(formData.get('validFrom'), 'Valid From')
    const expiresAt = parseRequiredIstDatetime(formData.get('expiresAt'), 'Expires At')

    if (resourceType === 'DEPARTMENT_REPORT') {
      await createDepartmentReportGrant(principal, {
        recipientUserId: String(formData.get('recipientUserId') ?? ''),
        departmentId: String(formData.get('departmentId') ?? ''),
        academicYearId: String(formData.get('academicYearId') ?? ''),
        reportPreset: String(formData.get('reportPreset') ?? ''),
        responsibilityName: String(formData.get('responsibilityName') ?? ''),
        reason: String(formData.get('reason') ?? ''),
        capabilities,
        validFrom,
        expiresAt,
      })
    } else {
      await createEventAccessGrant(principal, {
        recipientUserId: String(formData.get('recipientUserId') ?? ''),
        eventId: String(formData.get('eventId') ?? ''),
        responsibilityName: String(formData.get('responsibilityName') ?? ''),
        reason: String(formData.get('reason') ?? ''),
        capabilities,
        validFrom,
        expiresAt,
      })
    }
    revalidatePath('/admin/access-management')
    revalidatePath('/responsibilities')
    return { status: 'success', message: 'Delegated access granted.' }
  } catch (err) {
    return { status: 'error', message: sanitizeExplicitClientError(err, 'Unable to grant delegated access.') }
  }
}

export async function revokeEventAccessGrantAction(
  _prev: DelegatedActionState,
  formData: FormData,
): Promise<DelegatedActionState> {
  try {
    const principal = await getCurrentPrincipal()
    await revokeEventAccessGrant(principal, {
      grantId: String(formData.get('grantId') ?? ''),
      expectedVersion: Number(formData.get('expectedVersion') ?? 0),
      revocationReason: String(formData.get('revocationReason') ?? ''),
    })
    revalidatePath('/admin/access-management')
    revalidatePath('/responsibilities')
    return { status: 'success', message: 'Delegated access revoked.' }
  } catch (err) {
    return { status: 'error', message: sanitizeExplicitClientError(err, 'Unable to revoke delegated access.') }
  }
}

export async function renewAccessGrantAction(
  _prev: DelegatedActionState,
  formData: FormData,
): Promise<DelegatedActionState> {
  try {
    const principal = await getCurrentPrincipal()
    const renewNow = formData.get('renewNow') === 'true'
    const expiresAt = parseRequiredIstDatetime(formData.get('expiresAt'), 'New Expiry')
    // Derive immediate renewal activation instant server-side to avoid client clock drift.
    const validFrom = renewNow ? new Date() : parseRequiredIstDatetime(formData.get('validFrom'), 'Valid From')
    await renewAccessGrant(principal, {
      grantId: String(formData.get('grantId') ?? ''),
      expectedVersion: Number(formData.get('expectedVersion') ?? 0),
      validFrom,
      expiresAt,
      renewalReason: String(formData.get('renewalReason') ?? ''),
    })
    revalidatePath('/admin/access-management')
    revalidatePath('/responsibilities')
    return { status: 'success', message: 'Delegated access renewed.' }
  } catch (err) {
    return { status: 'error', message: sanitizeExplicitClientError(err, 'Unable to renew delegated access.') }
  }
}

export async function searchDelegationRecipientsAction(query: string) {
  try {
    const principal = await getCurrentPrincipal()
    const items = await searchEligibleDelegationRecipients(principal, query)
    return { status: 'success' as const, items }
  } catch (err) {
    return { status: 'error' as const, items: [], message: sanitizeExplicitClientError(err, 'Unable to search recipients.') }
  }
}

export async function searchDelegationEventsAction(input: { q?: string; page?: number }) {
  try {
    const principal = await getCurrentPrincipal()
    const result = await searchEligibleDelegationEvents(principal, {
      q: input.q,
      page: input.page,
      pageSize: 25,
    })
    return { status: 'success' as const, ...result }
  } catch (err) {
    return {
      status: 'error' as const,
      items: [] as Array<{ id: string; title: string; status: string }>,
      total: 0,
      page: 1,
      pageSize: 25,
      message: sanitizeExplicitClientError(err, 'Unable to search events.'),
    }
  }
}

export async function markDelegatedAttendanceAction(input: {
  eventId: string
  participationId: string
  expectedAttendanceStatus: string
  attendanceStatus: 'PRESENT' | 'ABSENT'
}): Promise<DelegatedActionState> {
  try {
    const principal = await getCurrentPrincipal()
    await markDelegatedEventAttendance(principal, input)
    revalidatePath(`/responsibilities/${input.eventId}`)
    return { status: 'success', message: 'Attendance updated.' }
  } catch (err) {
    return { status: 'error', message: sanitizeExplicitClientError(err, 'Unable to update attendance.') }
  }
}
