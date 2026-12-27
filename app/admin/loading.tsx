import { SlowPageRecovery } from '@/components/shared/slow-page-recovery'
export default function AdminLoading() {
  return (
    <>
      <SlowPageRecovery />
      <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading admin workspace">
        <div className="h-24 rounded-[20px] bg-muted/60" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="h-28 rounded-[20px] bg-muted/60" />
          <div className="h-28 rounded-[20px] bg-muted/60" />
          <div className="h-28 rounded-[20px] bg-muted/60" />
          <div className="h-28 rounded-[20px] bg-muted/60" />
        </div>
        <div className="h-72 rounded-[20px] bg-muted/60" />
      </div>
    </>
  )
}
