import pg from 'pg'

/**
 * Test-only maintenance cleanup helper for no-DELETE tables (PublicVerification,
 * EventPublicMedia, EventCategoryConfig). Caller MUST validate adminUrl with
 * assertSafeDisposablePgTargets() before calling.
 *
 * Keeps all application service tests running strictly under the restricted
 * attainly_runtime role without ever granting DELETE to runtime.
 */
export async function withMaintenanceCleanup(
  adminUrl: string,
  fn: (client: pg.Client) => Promise<void>,
): Promise<void> {
  if (!adminUrl) return
  const client = new pg.Client({ connectionString: adminUrl })
  await client.connect()
  try {
    await fn(client)
  } finally {
    await client.end()
  }
}

export async function deleteTestPublicVerifications(
  adminUrl: string,
  institutionId: string,
  recordIds: readonly string[],
): Promise<void> {
  if (recordIds.length === 0) return
  await withMaintenanceCleanup(adminUrl, async (client) => {
    await client.query(
      'DELETE FROM "PublicVerification" WHERE institution_id = $1 AND "recordId" = ANY($2::text[])',
      [institutionId, [...recordIds]],
    )
  })
}

export async function deleteTestEventPublicMedia(
  adminUrl: string,
  institutionId: string,
  eventIds: readonly string[],
): Promise<void> {
  if (eventIds.length === 0) return
  await withMaintenanceCleanup(adminUrl, async (client) => {
    await client.query(
      'DELETE FROM "EventPublicMedia" WHERE institution_id = $1 AND "eventId" = ANY($2::text[])',
      [institutionId, [...eventIds]],
    )
  })
}

export async function deleteTestEventCategoryConfig(
  adminUrl: string,
  institutionId: string,
  code: string,
): Promise<void> {
  await withMaintenanceCleanup(adminUrl, async (client) => {
    await client.query(
      'DELETE FROM "EventCategoryConfig" WHERE institution_id = $1 AND code = $2',
      [institutionId, code],
    )
  })
}
