import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const ALGO = 'aes-256-gcm'
const IV_BYTES = 12
const VERSION_PREFIX = 'v1'

/**
 * Encrypts a sensitive string (OAuth token or PKCE verifier) using AES-256-GCM
 * with a unique random 96-bit nonce and authenticated context (AAD).
 */
export function encryptGitHubSecret(plaintext: string, key: Buffer, aadContext: string): string {
  if (key.length !== 32) {
    throw new Error('Encryption key must be exactly 32 bytes.')
  }
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGO, key, iv)
  cipher.setAAD(Buffer.from(aadContext, 'utf8'))
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return `${VERSION_PREFIX}:${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`
}

/**
 * Decrypts a value produced by encryptGitHubSecret, verifying both the GCM tag
 * and the exact AAD context so ciphertexts cannot be swapped across users/tenants.
 */
export function decryptGitHubSecret(payload: string, key: Buffer, aadContext: string): string {
  if (key.length !== 32) {
    throw new Error('Encryption key must be exactly 32 bytes.')
  }
  const parts = payload.split(':')
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error('Invalid encrypted secret format.')
  }
  const [, ivB64, tagB64, dataB64] = parts
  const iv = Buffer.from(ivB64, 'base64url')
  const authTag = Buffer.from(tagB64, 'base64url')
  const data = Buffer.from(dataB64, 'base64url')
  if (iv.length !== IV_BYTES || authTag.length !== 16) {
    throw new Error('Invalid encrypted secret parameters.')
  }
  const decipher = createDecipheriv(ALGO, key, iv)
  decipher.setAAD(Buffer.from(aadContext, 'utf8'))
  decipher.setAuthTag(authTag)
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()])
  return decrypted.toString('utf8')
}

export function generateOAuthState(): { state: string; stateHash: string } {
  const state = randomBytes(32).toString('base64url')
  return { state, stateHash: hashOAuthState(state) }
}

export function hashOAuthState(state: string): string {
  return createHash('sha256').update(state, 'utf8').digest('hex')
}

export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url')
  return { verifier, challenge }
}
