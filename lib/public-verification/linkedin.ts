/**
 * Official LinkedIn sharing & Add-to-Profile URL builders.
 * Zero OAuth, zero deprecated parameters, zero scraping.
 *
 * Note: LinkedIn's official share-offsite endpoint accepts ONLY `url` — it does
 * not support prefilled caption text. Pair with Copy Caption so the user can
 * paste their edited caption directly on LinkedIn.
 */

export function buildLinkedInShareUrl(publicVerificationUrl: string): string {
  const url = new URL('https://www.linkedin.com/sharing/share-offsite/')
  url.searchParams.set('url', publicVerificationUrl)
  return url.toString()
}

export interface LinkedInCertificationParams {
  name: string
  organizationName: string | null | undefined
  issueDateIso: string | null | undefined
  expirationDateIso?: string | null | undefined
  issuerCredentialId?: string | null | undefined
  publicVerificationUrl: string
}

function parseYearMonth(iso: string | null | undefined): { year: string; month: string } | null {
  if (!iso) return null
  const m = iso.match(/^(\d{4})-(\d{2})/)
  if (!m) return null
  const yearNum = Number(m[1])
  const monthNum = Number(m[2])
  if (yearNum < 1950 || yearNum > 2100 || monthNum < 1 || monthNum > 12) return null
  return { year: String(yearNum), month: String(monthNum) }
}

/**
 * Builds an official LinkedIn "Add to Profile — Licenses & Certifications" URL.
 * Returns null if the record lacks required fields (name or actual issuing organization).
 * Never substitutes Attainly's internal verificationRef as the original issuer's certId.
 */
export function buildLinkedInAddCertificationUrl(
  params: LinkedInCertificationParams,
): string | null {
  const name = params.name.trim()
  const org = params.organizationName?.trim() ?? ''
  if (!name || !org) return null

  const url = new URL('https://www.linkedin.com/profile/add')
  url.searchParams.set('startTask', 'CERTIFICATION_NAME')
  url.searchParams.set('name', name)
  url.searchParams.set('organizationName', org)

  const issued = parseYearMonth(params.issueDateIso)
  if (issued) {
    url.searchParams.set('issueYear', issued.year)
    url.searchParams.set('issueMonth', issued.month)
  }

  const expires = parseYearMonth(params.expirationDateIso)
  if (expires) {
    url.searchParams.set('expirationYear', expires.year)
    url.searchParams.set('expirationMonth', expires.month)
  }

  const certId = params.issuerCredentialId?.trim()
  if (certId && !/^ATT-VRF-/i.test(certId)) {
    url.searchParams.set('certId', certId)
  }

  url.searchParams.set('certUrl', params.publicVerificationUrl)
  return url.toString()
}
