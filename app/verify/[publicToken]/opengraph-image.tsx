import { ImageResponse } from 'next/og'
import { resolvePublicVerificationByTokenService } from '@/lib/server/public-verification/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const alt = 'Attainly Verified Credential'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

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
            flexDirection: 'column',
            justifyContent: 'space-between',
            backgroundColor: '#f8fafc',
            padding: '64px',
            color: '#0f172a',
            fontFamily: 'sans-serif',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div
              style={{
                width: '56px',
                height: '56px',
                borderRadius: '14px',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '28px',
                fontWeight: 800,
              }}
            >
              A
            </div>
            <div style={{ fontSize: '28px', fontWeight: 700 }}>Attainly Verification</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontSize: '46px', fontWeight: 800 }}>Verification Unavailable</div>
            <div style={{ fontSize: '24px', color: '#475569' }}>
              This credential link is no longer active or could not be found.
            </div>
          </div>
          <div style={{ fontSize: '20px', color: '#64748b' }}>Public Verification Registry</div>
        </div>
      ),
      { ...size },
    )
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#ffffff',
          border: '18px solid #0f766e',
          padding: '56px 64px',
          color: '#0f172a',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div
              style={{
                width: '54px',
                height: '54px',
                borderRadius: '14px',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '28px',
                fontWeight: 800,
              }}
            >
              A
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: '26px', fontWeight: 800 }}>Attainly</span>
              <span style={{ fontSize: '16px', color: '#64748b' }}>Digital Credential Verification</span>
            </div>
          </div>
          <div
            style={{
              backgroundColor: '#ecfdf5',
              color: '#065f46',
              border: '2px solid #a7f3d0',
              borderRadius: '999px',
              padding: '10px 22px',
              fontSize: '18px',
              fontWeight: 700,
            }}
          >
            {data.authorityLabel}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ fontSize: '22px', color: '#0f766e', fontWeight: 700 }}>
            {data.recordTypeLabel}
          </div>
          <div style={{ fontSize: '50px', fontWeight: 800, lineHeight: 1.12 }}>
            {data.title.length > 72 ? `${data.title.slice(0, 69)}…` : data.title}
          </div>
          {data.recipientName && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '28px', color: '#334155' }}>
              <span>Awarded to</span>
              <strong style={{ color: '#0f172a' }}>{data.recipientName}</strong>
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTop: '2px solid #e2e8f0',
            paddingTop: '24px',
            fontSize: '20px',
            color: '#475569',
          }}
        >
          <span>
            {data.issuingOrganization
              ? `Issued by ${data.issuingOrganization}`
              : data.institutionName || 'Verified Institution'}
          </span>
          <span style={{ fontWeight: 700, color: '#0f172a' }}>{data.verificationRef}</span>
        </div>
      </div>
    ),
    { ...size },
  )
}
