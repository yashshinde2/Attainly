import { SlowPageRecovery } from '@/components/shared/slow-page-recovery'
import styles from '@/components/shared/portal.module.css'

export default function FacultyLoading() {
  return (
    <>
      <SlowPageRecovery />
      <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading faculty workspace">
        <div className="h-20 rounded-2xl bg-[var(--stroke)]/50" />
        <div className={styles.grid}>
          <div className="h-64 rounded-[20px] bg-[var(--stroke)]/50" />
          <div className="h-64 rounded-[20px] bg-[var(--stroke)]/50" />
        </div>
        <div className="h-56 rounded-[20px] bg-[var(--stroke)]/50" />
      </div>
    </>
  )
}
