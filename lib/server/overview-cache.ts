/**
 * Cross-request process-local Map caching is intentionally disabled so multi-worker
 * deployments never serve stale overview counts after mutations in another worker.
 */
export function getCachedOverview<T>(_key: string): T | null {
  return null
}

export function setCachedOverview<T>(_key: string, _value: T, _ttlMs = 30_000): void {
  // No-op: fresh PostgreSQL reads per request prevent cross-worker staleness.
}

export function invalidateInstitutionOverviewCache(_institutionId: string): void {
  // No-op
}
