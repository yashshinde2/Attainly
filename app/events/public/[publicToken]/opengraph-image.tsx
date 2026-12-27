import { ImageResponse } from 'next/og'
import { resolvePublicEventByTokenService } from '@/lib/server/public-verification/event-service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const alt = 'Attainly Institutional Event'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

function AttainlyMark({ sizePx = 44 }: { sizePx?: number }) {
  return (
    <svg width={sizePx} height={Math.round((sizePx * 34) / 36)} viewBox="0 0 36 34">
      <path fill="#ff5b33" d="M0 31 15 3Q18 -2 21 3L36 31H25L18 16 10 31Z" />
      <path fill="#ce391a" d="m18 16 7 15H10Z" />
      <path fill="#ffffff" d="M10 31h15l-11-7Z" />
    </svg>
  )
}

export default async function EventOpenGraphImage({
  params,
}: {
  params: Promise<{ publicToken: string }>
}) {
  const { publicToken } = await params
  const data = await resolvePublicEventByTokenService(publicToken)

  if (data.state !== 'VALID') {
    return new ImageResponse(
      (
        <div style={{ width: '100%', height: '100%', display: 'flex', backgroundColor: '#f6f7fb', padding: '40px', fontFamily: 'sans-serif' }}>
          <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', backgroundColor: '#ffffff', borderLeft: '14px solid #ff5b33', borderRadius: '20px', padding: '56px 64px', color: '#132249' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <AttainlyMark sizePx={48} />
              <span style={{ fontSize: '32px', fontWeight: 800 }}>Attainly</span>
            </div>
            <span style={{ fontSize: '46px', fontWeight: 800 }}>Event Unavailable</span>
            <span style={{ fontSize: '20px', color: '#64748b' }}>Public Institutional Event Registry</span>
          </div>
        </div>
      ),
      { ...size },
    )
  }

  const isCancelled = data.eventStatus === 'CANCELLED'
  const isHighlights = data.recordType === 'ADMIN_EVENT_HIGHLIGHTS' || data.eventStatus === 'COMPLETED'
  const badge = isCancelled ? 'Event Cancelled' : isHighlights ? 'Event Highlights' : 'Upcoming Event'
  const dateLabel = new Date(data.startsAtIso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', backgroundColor: '#f6f7fb', padding: '32px', fontFamily: 'sans-serif' }}>
        <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', backgroundColor: '#ffffff', borderLeft: `16px solid ${isCancelled ? '#ef4444' : '#ff5b33'}`, borderRadius: '20px', padding: '48px 56px', color: '#132249' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <AttainlyMark sizePx={48} />
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: '30px', fontWeight: 800 }}>Attainly</span>
                <span style={{ fontSize: '15px', color: '#64748b' }}>Institutional Event</span>
              </div>
            </div>
            <div style={{ display: 'flex', borderRadius: '999px', padding: '10px 22px', fontSize: '18px', fontWeight: 700, backgroundColor: isCancelled ? '#fef2f2' : isHighlights ? '#ecfdf5' : '#eef2f9', color: isCancelled ? '#b91c1c' : isHighlights ? '#065f46' : '#132249' }}>
              <span>{badge}</span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <span style={{ fontSize: '20px', fontWeight: 700, color: '#ff5b33' }}>{data.categoryLabel}</span>
            <span style={{ fontSize: data.title.length > 52 ? '42px' : '52px', fontWeight: 800, lineHeight: 1.12 }}>
              {data.title.length > 82 ? `${data.title.slice(0, 79)}…` : data.title}
            </span>
            <span style={{ fontSize: '24px', color: '#475569' }}>
              {isHighlights && data.stats && data.stats.confirmedAttendance > 0
                ? `${data.stats.confirmedAttendance} Confirmed Attendee${data.stats.confirmedAttendance === 1 ? '' : 's'} · ${dateLabel}`
                : [dateLabel, data.venue].filter(Boolean).join(' · ')}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '2px solid #e2e8f0', paddingTop: '20px' }}>
            <span style={{ fontSize: '20px', fontWeight: 700 }}>{data.institutionName || data.departmentName || 'Institutional Event'}</span>
            <span style={{ fontSize: '18px', fontWeight: 700, color: '#64748b' }}>{data.verificationRef}</span>
          </div>
        </div>
      </div>
    ),
    { ...size },
  )
}
