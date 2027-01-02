import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import {
  buildAiChildEnv,
  isLocalhostDbUrl,
  resolveAiPaths,
} from '../lib/platform.mjs'

test('resolveAiPaths honors ATTAINLY_SHARED_MODELS_DIR without coupling venv/runtime', () => {
  const prevWs = process.env.ATTAINLY_AI_WORKSPACE
  const prevShared = process.env.ATTAINLY_SHARED_MODELS_DIR
  const prevOcr = process.env.ATTAINLY_AI_MODEL_DIR
  const prevLlm = process.env.ATTAINLY_LLM_MODEL_DIR
  try {
    process.env.ATTAINLY_AI_WORKSPACE = path.resolve('/tmp/attainly-os-ws')
    process.env.ATTAINLY_SHARED_MODELS_DIR = path.resolve('/tmp/attainly-shared-models')
    delete process.env.ATTAINLY_AI_MODEL_DIR
    delete process.env.ATTAINLY_LLM_MODEL_DIR
    const p = resolveAiPaths(process.cwd())
    assert.equal(p.ocrModelDir, path.join(path.resolve('/tmp/attainly-shared-models'), 'paddleocr-vl-1.8'))
    assert.equal(p.llmModelDir, path.join(path.resolve('/tmp/attainly-shared-models'), 'assistant', 'models'))
    assert.ok(p.venvDir.startsWith(path.resolve('/tmp/attainly-os-ws')))
    assert.ok(p.llamaRuntimeDir.startsWith(path.resolve('/tmp/attainly-os-ws')))
  } finally {
    if (prevWs === undefined) delete process.env.ATTAINLY_AI_WORKSPACE
    else process.env.ATTAINLY_AI_WORKSPACE = prevWs
    if (prevShared === undefined) delete process.env.ATTAINLY_SHARED_MODELS_DIR
    else process.env.ATTAINLY_SHARED_MODELS_DIR = prevShared
    if (prevOcr === undefined) delete process.env.ATTAINLY_AI_MODEL_DIR
    else process.env.ATTAINLY_AI_MODEL_DIR = prevOcr
    if (prevLlm === undefined) delete process.env.ATTAINLY_LLM_MODEL_DIR
    else process.env.ATTAINLY_LLM_MODEL_DIR = prevLlm
  }
})

test('isLocalhostDbUrl accepts only loopback hosts and rejects remote hosts', () => {
  assert.equal(isLocalhostDbUrl('postgresql://u:p@127.0.0.1:55435/db').ok, true)
  assert.equal(isLocalhostDbUrl('postgresql://u:p@localhost:5432/db').ok, true)
  assert.equal(isLocalhostDbUrl('postgresql://u:p@db.supabase.co:5432/postgres').ok, false)
  assert.equal(isLocalhostDbUrl('').ok, false)
})

test('buildAiChildEnv strips database, auth, blob, and cron secrets', () => {
  const prevDb = process.env.DATABASE_URL
  const prevAuth = process.env.NEXTAUTH_SECRET
  const prevBlob = process.env.BLOB_READ_WRITE_TOKEN
  const prevCron = process.env.CRON_SECRET
  try {
    process.env.DATABASE_URL = 'postgresql://secret'
    process.env.NEXTAUTH_SECRET = 'secret-auth'
    process.env.BLOB_READ_WRITE_TOKEN = 'secret-blob'
    process.env.CRON_SECRET = 'secret-cron'
    const env = buildAiChildEnv({ ATTAINLY_AI_SERVICE_TOKEN: 'ephemeral' })
    assert.equal(env.DATABASE_URL, undefined)
    assert.equal(env.NEXTAUTH_SECRET, undefined)
    assert.equal(env.BLOB_READ_WRITE_TOKEN, undefined)
    assert.equal(env.CRON_SECRET, undefined)
    assert.equal(env.ATTAINLY_AI_SERVICE_TOKEN, 'ephemeral')
  } finally {
    if (prevDb === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = prevDb
    if (prevAuth === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = prevAuth
    if (prevBlob === undefined) delete process.env.BLOB_READ_WRITE_TOKEN
    else process.env.BLOB_READ_WRITE_TOKEN = prevBlob
    if (prevCron === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = prevCron
  }
})
