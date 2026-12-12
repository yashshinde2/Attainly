import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'

export function demoId(namespace: string, key: string): string {
  const hash = createHash('sha256').update(`${namespace}:${key}`).digest('hex').slice(0, 16)
  return `d13b_${namespace}_${hash}`
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface DemoSeedManifest {
  seedVersion: string
  generatedAt: string
  baselineTimestamp?: string
  targetFingerprint?: string
  targetHost?: string
  targetDatabase?: string
  referenceDate: string
  institutionId: string
  controlInstitutionId: string
  counts: {
    departments: number
    courses: number
    academicYears: number
    batches: number
    users: number
    students: number
    faculty: number
    events: number
    participations: number
    achievements: number
    documents: number
    verifications: number
    dataRequests: number
    inspections: number
    exportJobs: number
    importJobs: number
  }
  ids: {
    institutionIds: string[]
    userIds: string[]
    eventIds: string[]
    documentIds: string[]
    inspectionIds: string[]
    dataRequestIds: string[]
    exportJobIds: string[]
    importJobIds: string[]
  }
  credentials: Array<{
    role: string
    email: string
    userId: string
    note: string
  }>
}

export const DEFAULT_MANIFEST_PATH = process.env.ATTAINLY_DEMO_MANIFEST_PATH
  || path.join(process.cwd(), 'lib', 'demo-seed', '.demo-seed-manifest.json')

export function writeManifest(manifest: DemoSeedManifest, filePath = DEFAULT_MANIFEST_PATH): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(manifest, null, 2), 'utf8')
}

export function readManifest(filePath = DEFAULT_MANIFEST_PATH): DemoSeedManifest | null {
  if (!fs.existsSync(filePath)) return null
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as DemoSeedManifest
}
