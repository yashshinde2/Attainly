import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  isIsolatedLocalDatabase,
  REAL_READ_ONLY_TOOLS,
} from '../lib/server/assistant/tool-executor'
import { extractDisplayFirstName } from '../lib/server/assistant-gateway'
import { getAssistantDataModeLabel } from '../lib/assistant/types'

describe('Sprint 9.8 — Real Read-Only Tool Bridge Safety', () => {
  it('allows only localhost / 127.0.0.1 databases in real_local mode', () => {
    assert.equal(isIsolatedLocalDatabase('postgresql://u:p@127.0.0.1:55435/attainly'), true)
    assert.equal(isIsolatedLocalDatabase('postgresql://u:p@localhost:5432/attainly'), true)
  })

  it('fails closed on remote, Supabase production, empty, or malformed DB URLs', () => {
    assert.equal(isIsolatedLocalDatabase('postgresql://u:p@db.abcd.supabase.co:5432/postgres'), false)
    assert.equal(isIsolatedLocalDatabase('postgresql://u:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres'), false)
    assert.equal(isIsolatedLocalDatabase(''), false)
    assert.equal(isIsolatedLocalDatabase('not-a-valid-url'), false)
  })

  it('exposes strictly read-only tools and zero mutating operations', () => {
    assert.equal(REAL_READ_ONLY_TOOLS.size, 9)
    for (const tool of REAL_READ_ONLY_TOOLS) {
      assert.equal(/create|update|delete|drop|write|prepare_event|prepare_data/i.test(tool), false, tool)
    }
  })

  it('strips honorifics cleanly in extractDisplayFirstName', () => {
    assert.equal(extractDisplayFirstName('Dr. Aditya Patil'), 'Aditya')
    assert.equal(extractDisplayFirstName('Prof. Sneha Deshmukh'), 'Sneha')
    assert.equal(extractDisplayFirstName('Shri Rajesh Kulkarni'), 'Rajesh')
    assert.equal(extractDisplayFirstName('Dr.'), '')
    assert.equal(extractDisplayFirstName(''), '')
    assert.equal(extractDisplayFirstName('आरव पाटील'), 'आरव')
  })

  it('derives accurate assistant data-mode labels', () => {
    process.env.NEXT_PUBLIC_ASSISTANT_ENABLED = 'true'
    process.env.NEXT_PUBLIC_ASSISTANT_DATA_MODE = 'real_local'
    assert.equal(getAssistantDataModeLabel(), 'Local workspace · Test database')
    process.env.NEXT_PUBLIC_ASSISTANT_DATA_MODE = 'synthetic'
    assert.equal(getAssistantDataModeLabel(), 'Demo mode · Sample data')
    process.env.NEXT_PUBLIC_ASSISTANT_ENABLED = 'false'
    assert.equal(getAssistantDataModeLabel(), 'Assistant unavailable')
  })
})
