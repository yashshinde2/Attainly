import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isEventWinnerParticipation } from '../lib/event-winner'

describe('Phase 06 — Final Delegation & Winner Parity', () => {
  it('A02: classifies event winners identically across all required fixtures', () => {
    // True cases
    assert.equal(isEventWinnerParticipation({ registrationStatus: 'REGISTERED', role: 'WINNER', position: null }), true)
    assert.equal(isEventWinnerParticipation({ registrationStatus: 'REGISTERED', role: 'PARTICIPANT', position: '1st Place' }), true)
    assert.equal(isEventWinnerParticipation({ registrationStatus: 'REGISTERED', role: 'PARTICIPANT', position: 'Second Prize' }), true)
    assert.equal(isEventWinnerParticipation({ registrationStatus: 'REGISTERED', role: 'PARTICIPANT', position: '3rd' }), true)
    assert.equal(isEventWinnerParticipation({ registrationStatus: 'REGISTERED', role: 'PARTICIPANT', position: 'Finalist' }), true)

    // False cases
    assert.equal(isEventWinnerParticipation({ registrationStatus: 'REGISTERED', role: 'PARTICIPANT', position: null }), false)
    assert.equal(isEventWinnerParticipation({ registrationStatus: 'REGISTERED', role: 'PARTICIPANT', position: '' }), false)
    assert.equal(isEventWinnerParticipation({ registrationStatus: 'REGISTERED', role: 'PARTICIPANT', position: 'Participation certificate' }), false)
    assert.equal(isEventWinnerParticipation({ registrationStatus: 'CANCELLED', role: 'WINNER', position: '1st Place' }), false)
  })
})
