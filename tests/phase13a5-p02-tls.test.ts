import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { resolvePgConnectionConfig, resolveSupabaseCaPem, SUPABASE_ROOT_2021_CA_PEM } from '../lib/server/db-tls'

const REPO_ROOT = process.cwd()

test('Phase 13A.5-P0.2: certificates/prod-ca-2021.crt is a valid public Supabase Root CA without private keys', () => {
  const pem = readFileSync(join(REPO_ROOT, 'certificates', 'prod-ca-2021.crt'), 'utf8')
  assert.equal(/PRIVATE KEY/i.test(pem), false)
  assert.equal(pem.replace(/\r\n/g, '\n').trim(), SUPABASE_ROOT_2021_CA_PEM.trim())
  const cert = new crypto.X509Certificate(pem)
  assert.equal(cert.ca, true)
  assert.match(cert.subject, /Supabase Root 2021 CA/)
})

test('Phase 13A.5-P0.2: resolvePgConnectionConfig enforces strict TLS on remote hosts and preserves loopback fixtures', () => {
  const localCfg = resolvePgConnectionConfig('postgresql://postgres@127.0.0.1:55432/attainly_test')
  assert.equal(localCfg.isLoopback, true)
  assert.equal(localCfg.ssl, undefined)

  for (const mode of ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'no-verify']) {
    assert.throws(
      () => resolvePgConnectionConfig(`postgresql://postgres:pw@aws-1-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=${mode}`),
      /sslmode=verify-full/i,
    )
  }

  assert.throws(
    () =>
      resolvePgConnectionConfig('postgresql://postgres@127.0.0.1:5432/postgres', {
        ...process.env,
        VERCEL: '1',
      }),
    /Loopback database host/i,
  )

  const remoteCfg = resolvePgConnectionConfig(
    'postgresql://postgres:pw@aws-1-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=verify-full&sslrootcert=C:/fake/path.crt',
  )
  assert.equal(remoteCfg.isLoopback, false)
  assert.equal(remoteCfg.ssl?.rejectUnauthorized, true)
  assert.equal(remoteCfg.ssl?.minVersion, 'TLSv1.2')
  assert.ok(typeof remoteCfg.ssl?.ca === 'string' && remoteCfg.ssl.ca.includes('BEGIN CERTIFICATE'))
  assert.equal(remoteCfg.connectionString.includes('sslmode='), false)
  assert.equal(remoteCfg.connectionString.includes('sslrootcert='), false)
  assert.equal(remoteCfg.connectionString.includes('pgbouncer=true'), true)
})

test('Phase 13A.5-P0.2: resolveSupabaseCaPem rejects private key material in env', () => {
  assert.throws(
    () =>
      resolveSupabaseCaPem({
        ...process.env,
        DATABASE_SSL_CA_PEM: '-----BEGIN RSA PRIVATE KEY-----\nABC\n-----END RSA PRIVATE KEY-----',
      }),
    /never private keys/i,
  )
})

test('Phase 13A.5-P0.2: runtime database modules never disable certificate verification and next.config traces CA cert', () => {
  const dbTs = readFileSync(join(REPO_ROOT, 'lib', 'server', 'db.ts'), 'utf8')
  const dbTlsTs = readFileSync(join(REPO_ROOT, 'lib', 'server', 'db-tls.ts'), 'utf8')
  const seedTs = readFileSync(join(REPO_ROOT, 'prisma', 'seed.ts'), 'utf8')
  const nextCfg = readFileSync(join(REPO_ROOT, 'next.config.mjs'), 'utf8')

  for (const src of [dbTs, dbTlsTs, seedTs]) {
    assert.equal(/rejectUnauthorized\s*:\s*false/.test(src), false)
    assert.equal(/NODE_TLS_REJECT_UNAUTHORIZED/.test(src), false)
  }
  assert.match(nextCfg, /outputFileTracingIncludes[\s\S]*prod-ca-2021\.crt/)
})
