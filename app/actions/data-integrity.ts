'use server'

import { revalidatePath } from 'next/cache'
import { sanitizeExplicitClientError } from '@/lib/server/api-error'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { assignMissingProfileDepartment } from '@/lib/server/services/data-integrity'

export interface DataIntegrityActionState {
  status: 'idle' | 'success' | 'error'
  message: string
}

export async function assignMissingDepartmentAction(
  _prev: DataIntegrityActionState,
  formData: FormData,
): Promise<DataIntegrityActionState> {
  try {
    const principal = await getCurrentPrincipal()
    const profileType = String(formData.get('profileType') ?? '')
    const profileId = String(formData.get('profileId') ?? '')
    const departmentId = String(formData.get('departmentId') ?? '')
    const reason = String(formData.get('reason') ?? '')

    if (profileType !== 'STUDENT' && profileType !== 'FACULTY') {
      return { status: 'error', message: 'Invalid profile type.' }
    }

    const res = await assignMissingProfileDepartment({
      principal,
      profileType,
      profileId,
      departmentId,
      reason,
    })

    revalidatePath('/admin')
    revalidatePath('/admin/people')
    return {
      status: 'success',
      message: `Department ${res.departmentCode} assigned and recorded in the audit log.`,
    }
  } catch (err) {
    return {
      status: 'error',
      message: sanitizeExplicitClientError(err, 'Failed to assign department.'),
    }
  }
}
