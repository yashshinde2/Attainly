import 'server-only'
import { redirect } from 'next/navigation'
import { getCurrentPrincipalWithShellContext } from '@/lib/server/current-principal'
import { AuthenticationRequiredError, PasswordChangeRequiredError } from '@/lib/server/action-guard'
import { filterNavGroupsByPermissions, type PortalType } from '@/lib/portal-navigation'

export async function getPortalShellContext(portal: PortalType) {
  let ctx
  try {
    ctx = await getCurrentPrincipalWithShellContext()
  } catch (err) {
    if (err instanceof PasswordChangeRequiredError) {
      redirect('/change-password')
    }
    if (err instanceof AuthenticationRequiredError) {
      redirect('/login')
    }
    throw err
  }

  const navGroups = filterNavGroupsByPermissions(portal, ctx.principal.permissions)

  return {
    portal,
    navGroups,
    institutionName: ctx.institutionName,
    userName: ctx.userName || 'Member',
    userEmail: ctx.userEmail,
    roleLabel: ctx.roleLabel || portal,
    academicYearLabel: ctx.academicYearLabel,
  }
}
