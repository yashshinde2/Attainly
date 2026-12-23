import { getCurrentPrincipal } from '@/lib/server/current-principal'
import {
  isDelegatedAccessEnabled,
  listMyActiveResponsibilities,
} from '@/lib/server/services/delegated-access'
import { MyResponsibilitiesView } from '@/components/delegation/my-responsibilities-view'

export default async function MyResponsibilitiesPage() {
  const principal = await getCurrentPrincipal()
  const enabled = isDelegatedAccessEnabled()
  const responsibilities = enabled ? await listMyActiveResponsibilities(principal) : []

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <MyResponsibilitiesView featureEnabled={enabled} responsibilities={responsibilities} />
    </main>
  )
}
