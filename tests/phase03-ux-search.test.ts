import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { resolveAuthorizedSearchIntents } from '../lib/search/intent-resolver'

describe('Phase 03 — Universal Search Intent Resolver & Authorization', () => {
  it('resolves student intents using real student_profile:read_own permission', () => {
    const perms = ['student_profile:read_own', 'achievement:create_own', 'student_profile:edit_own']

    const resumeHits = resolveAuthorizedSearchIntents(perms, 'my resume')
    assert.ok(resumeHits.some((h) => h.href === '/student/resume'))

    const docHits = resolveAuthorizedSearchIntents(perms, 'my documents')
    assert.ok(docHits.some((h) => h.href === '/student/documents'))

    const respHits = resolveAuthorizedSearchIntents(perms, 'my responsibilities')
    assert.ok(respHits.some((h) => h.href === '/responsibilities'))

    // Never leaks admin destinations to student
    const adminHits = resolveAuthorizedSearchIntents(perms, 'grant access')
    assert.equal(adminHits.some((h) => h.href.startsWith('/admin')), false)
    const verifHits = resolveAuthorizedSearchIntents(perms, 'unassigned verifications')
    assert.equal(verifHits.some((h) => h.href.startsWith('/admin')), false)
  })

  it('resolves faculty intents using real faculty_profile:read_own permission', () => {
    const perms = ['faculty_profile:read_own', 'faculty_profile:edit_own']

    const cvHits = resolveAuthorizedSearchIntents(perms, 'academic cv')
    assert.ok(cvHits.some((h) => h.href === '/faculty/cv'))

    const grantHits = resolveAuthorizedSearchIntents(perms, 'faculty grants')
    assert.ok(grantHits.some((h) => h.href === '/faculty/research'))

    const workloadHits = resolveAuthorizedSearchIntents(perms, 'teaching workload')
    assert.ok(workloadHits.some((h) => h.href === '/faculty/experience'))

    const respHits = resolveAuthorizedSearchIntents(perms, 'my responsibilities')
    assert.ok(respHits.some((h) => h.href === '/responsibilities'))

    // Never leaks admin destinations to faculty
    const adminHits = resolveAuthorizedSearchIntents(perms, 'data quality')
    assert.equal(adminHits.some((h) => h.href.startsWith('/admin')), false)
  })

  it('resolves admin verification, data quality, and expiring delegation intents', () => {
    const perms = ['record:verify', 'report:view', 'user:manage', 'institution:manage']

    assert.ok(
      resolveAuthorizedSearchIntents(perms, 'unassigned verifications').some(
        (h) => h.href === '/admin/verifications?unassignedOnly=1',
      ),
    )
    assert.ok(
      resolveAuthorizedSearchIntents(perms, 'missing evidence').some(
        (h) => h.href === '/admin/verifications?missingEvidenceOnly=1',
      ),
    )
    assert.ok(
      resolveAuthorizedSearchIntents(perms, 'data integrity').some(
        (h) => h.href === '/admin?tab=data-quality',
      ),
    )
    assert.ok(
      resolveAuthorizedSearchIntents(perms, 'data quality report').some(
        (h) => h.href === '/admin/reports?type=DATA_QUALITY',
      ),
    )
    assert.ok(
      resolveAuthorizedSearchIntents(perms, 'expiring responsibilities').some(
        (h) => h.href === '/admin/access-management?status=EXPIRING_SOON',
      ),
    )
  })

  it('supports mild typo tolerance without leaking unauthorized routes', () => {
    const studentPerms = ['student_profile:read_own']
    const adminPerms = ['record:verify', 'report:view']

    assert.ok(
      resolveAuthorizedSearchIntents(studentPerms, 'my resum').some(
        (h) => h.href === '/student/resume',
      ),
    )
    assert.ok(
      resolveAuthorizedSearchIntents(adminPerms, 'placment report').some(
        (h) => h.href === '/admin/reports?type=PLACEMENTS',
      ),
    )
    assert.equal(resolveAuthorizedSearchIntents([], 'my resum').length, 0)
  })
})
