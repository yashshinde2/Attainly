import { redirect } from 'next/navigation'
import { getCurrentPrincipalWithShellContext } from '@/lib/server/current-principal'
import { AssistantWorkspace } from '@/components/assistant/assistant-workspace'

export const dynamic = 'force-dynamic'

function portalHome(roleLabel: string): string {
  const r = roleLabel.toLowerCase()
  if (r.includes('admin') || r.includes('coordinator')) return '/admin'
  if (r.includes('faculty') || r.includes('professor') || r.includes('teacher')) return '/faculty'
  return '/student'
}

export default async function AssistantPage() {
  if (process.env.NEXT_PUBLIC_ASSISTANT_ENABLED !== 'true') {
    redirect('/')
  }
  let ctx
  try {
    ctx = await getCurrentPrincipalWithShellContext()
  } catch {
    redirect('/login')
  }
  return <AssistantWorkspace roleLabel={ctx.roleLabel} backHref={portalHome(ctx.roleLabel)} />
}
