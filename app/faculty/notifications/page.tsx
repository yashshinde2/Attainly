import { PortalDashboard } from '@/components/portal-dashboard'
import { StudentNotificationsSection } from '@/components/student/notifications-section'
import { DataRequestsPanel } from '@/components/shared/data-requests-panel'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { getFacultyNotifications } from '@/lib/server/services/faculty-portfolio'
import { listMyDataRequestsWithOptions } from '@/lib/server/services/data-requests'
import { listMyDelegationNotifications } from '@/lib/server/services/delegated-access'

export default async function FacultyNotificationsPage() {
  const principal = await getCurrentPrincipal()
  const [notifications, delegationNotifications, reqData] = await Promise.all([
    getFacultyNotifications(principal),
    listMyDelegationNotifications(principal),
    listMyDataRequestsWithOptions(principal),
  ])
  const merged = [...delegationNotifications, ...notifications].sort((a, b) =>
    a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0,
  )

  return (
    <PortalDashboard
      portal="faculty"
      content={
        <>
          <DataRequestsPanel
            requests={reqData.requests}
            myDocuments={reqData.myDocuments}
            myRecords={reqData.myRecords}
          />
          <StudentNotificationsSection notifications={merged} />
        </>
      }
    />
  )
}
