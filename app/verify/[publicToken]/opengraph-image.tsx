import { ImageResponse } from 'next/og'
import { resolvePublicVerificationByTokenService } from '@/lib/server/public-verification/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const alt = 'Attainly Verified Credential'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

function cleanText(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw.replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim()
}

function AttainlyMark({ sizePx = 44 }: { sizePx?: number }) {
  return (
    <svg width={sizePx} height={Math.round((sizePx * 34) / 36)} viewBox="0 0 36 34">
      <path fill="#ff5b33" d="M0 31 15 3Q18 -2 21 3L36 31H25L18 16 10 31Z" />
      <path fill="#ce391a" d="m18 16 7 15H10Z" />
      <path fill="#ffffff" d="M10 31h15l-11-7Z" />
    </svg>
  )
}

export default async function OpenGraphImage({
  params,
}: {
  params: Promise<{ publicToken: string }>
}) {
  const { publicToken } = await params
  const data = await resolvePublicVerificationByTokenService(publicToken)

  if (data.state !== 'VALID') {
    return new ImageResponse(
      (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            backgroundColor: '#f6f7fb',
            padding: '40px',
            fontFamily: 'sans-serif',
          }}
        >
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              backgroundColor: '#ffffff',
              borderLeft: '14px solid #ff5b33',
              borderRadius: '20px',
              padding: '56px 64px',
              color: '#132249',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <AttainlyMark sizePx={48} />
              <span style={{ fontSize: '32px', fontWeight: 800, color: '#132249' }}>Attainly</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <span style={{ fontSize: '48px', fontWeight: 800, color: '#132249' }}>
                Verification Unavailable
              </span>
              <span style={{ fontSize: '24px', color: '#475569' }}>
                This credential verification link is no longer active or could not be found.
              </span>
            </div>
            <span style={{ fontSize: '20px', color: '#64748b' }}>Public Verification Registry</span>
          </div>
        </div>
      ),
      { ...size },
    )
  }

  const rawTitle = cleanText(data.title)
  const titleFontSize = rawTitle.length > 56 ? 40 : rawTitle.length > 36 ? 46 : 54
  const instName = cleanText(data.institutionName)
  const issuerName = cleanText(data.issuingOrganization)

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          backgroundColor: '#f6f7fb',
          padding: '32px',
          fontFamily: 'sans-serif',
        }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            backgroundColor: '#ffffff',
            borderLeft: '16px solid #ff5b33',
            borderRadius: '20px',
            padding: '48px 56px',
            color: '#132249',
          }}
        >
          {/* Top Brand & Verified Pill */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <AttainlyMark sizePx={48} />
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: '30px', fontWeight: 800, color: '#132249' }}>Attainly</span>
                <span style={{ fontSize: '15px', color: '#64748b' }}>Verified Credential</span>
              </div>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor: '#ecfdf5',
                color: '#065f46',
                border: '2px solid #a7f3d0',
                borderRadius: '999px',
                padding: '10px 22px',
                fontSize: '18px',
                fontWeight: 700,
              }}
            >
              <span>{data.authorityLabel}</span>
            </div>
          </div>

          {/* Center Title, Category & Recipient */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={{ fontSize: '20px', fontWeight: 700, color: '#ff5b33' }}>
                {data.recordTypeLabel}
              </span>
              {data.statusBadge && (
                <span
                  style={{
                    backgroundColor: '#eef2f9',
                    color: '#132249',
                    borderRadius: '999px',
                    padding: '4px 16px',
                    fontSize: '17px',
                    fontWeight: 700,
                  }}
                >
                  {data.statusBadge}
                </span>
              )}
            </div>
            <span style={{ fontSize: `${titleFontSize}px`, fontWeight: 800, lineHeight: 1.12, color: '#132249' }}>
              {rawTitle.length > 84 ? `${rawTitle.slice(0, 81)}…` : rawTitle}
            </span>
            {data.recipientName && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '26px', color: '#334155' }}>
                <span>{data.recipientVerb || 'Awarded to'}</span>
                <span style={{ fontWeight: 700, color: '#132249' }}>{data.recipientName}</span>
              </div>
            )}
          </div>

          {/* Bottom Issuer, Verifying Institution & Ref */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              borderTop: '2px solid #e2e8f0',
              paddingTop: '20px',
              gap: '24px',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {issuerName && (
                <span style={{ fontSize: '20px', fontWeight: 700, color: '#132249' }}>
                  Issued by {issuerName}
                </span>
              )}
              {instName && (
                <span style={{ fontSize: '17px', color: '#475569' }}>
                  {instName}
                </span>
              )}
            </div>
            <span style={{ fontSize: '19px', fontWeight: 700, color: '#64748b' }}>
              {data.verificationRef}
            </span>
          </div>
        </div>
      </div>
    ),
    { ...size },
  )
}
