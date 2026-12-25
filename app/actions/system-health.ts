'use server'

import { revalidatePath } from 'next/cache'
import { sanitizeExplicitClientError } from '@/lib/server/api-error'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { requeueFailedExportJob } from '@/lib/server/services/system-health'

export interface SystemHealthActionState {
  status: 'idle' | 'success' | 'error'
  message: string
}

export async function retryFailedExportJobAction(
  _prev: SystemHealthActionState,
  formData: FormData,
): Promise<SystemHealthActionState> {
  try {
    const principal = await getCurrentPrincipal()
    const jobId = String(formData.get('jobId') ?? '').trim()
    if (!jobId) {
      return { status: 'error', message: 'Missing export job ID.' }
    }
    const res = await requeueFailedExportJob({ principal, jobId })
    revalidatePath('/admin')
    return {
      status: 'success',
      message: `Export job ${res.jobId.slice(0, 10)} re-queued for worker processing.`,
    }
  } catch (err) {
    return {
      status: 'error',
      message: sanitizeExplicitClientError(err, 'Failed to re-queue export job.'),
    }
  }
}
