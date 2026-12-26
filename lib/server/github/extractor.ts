import 'server-only'
import { createHash } from 'node:crypto'
import { sanitizeHomepageUrl, type GitHubRepoRecord } from './client'

export type ExtractionSource =
  | 'GITHUB_METADATA'
  | 'GITHUB_LANGUAGES'
  | 'README'
  | 'DEPENDENCY_MANIFEST'
  | 'REPOSITORY_CONFIGURATION'
  | 'USER_ENTERED'

export type ExtractionConfidence = 'HIGH' | 'MEDIUM' | 'LOW'

export interface ExtractedField<T> {
  value: T
  source: ExtractionSource
  confidence: ExtractionConfidence
  inferred: boolean
  requiresConfirmation: boolean
  warnings: string[]
}

export type TechCategory = 'language' | 'framework' | 'database' | 'library' | 'tool'

export interface DetectedTechnology {
  name: string
  category: TechCategory
  source: ExtractionSource
}

export interface RepositoryExtractionResult {
  repoId: string
  repoName: string
  fingerprint: string
  title: ExtractedField<string>
  description: ExtractedField<string | null>
  problemStatement: ExtractedField<string | null>
  objectives: ExtractedField<string[]>
  features: ExtractedField<string[]>
  outcomes: ExtractedField<string[]>
  technologies: DetectedTechnology[]
  topics: ExtractedField<string[]>
  repositoryUrl: ExtractedField<string>
  liveDemoUrl: ExtractedField<string | null>
  createdAt: string | null
  updatedAt: string
  warnings: string[]
}

// Explicit allowlist of public manifest files (never .env, keys, or credentials).
export const ALLOWED_MANIFEST_FILES = [
  'package.json',
  'requirements.txt',
  'pyproject.toml',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'pubspec.yaml',
  'go.mod',
  'Cargo.toml',
  'composer.json',
  'Dockerfile',
  'prisma/schema.prisma',
] as const

const MAX_README_BYTES = 128 * 1024
const MAX_MANIFEST_BYTES = 64 * 1024
const MAX_TOTAL_BYTES = 512 * 1024
const MAX_FEATURES = 8
const MAX_OBJECTIVES = 6
const MAX_TECHS = 24
const FETCH_TIMEOUT_MS = 8_000

const TECH_ALIASES: Record<string, { name: string; category: TechCategory }> = {
  // Languages
  javascript: { name: 'JavaScript', category: 'language' },
  typescript: { name: 'TypeScript', category: 'language' },
  python: { name: 'Python', category: 'language' },
  java: { name: 'Java', category: 'language' },
  kotlin: { name: 'Kotlin', category: 'language' },
  dart: { name: 'Dart', category: 'language' },
  go: { name: 'Go', category: 'language' },
  golang: { name: 'Go', category: 'language' },
  rust: { name: 'Rust', category: 'language' },
  php: { name: 'PHP', category: 'language' },
  sql: { name: 'SQL', category: 'language' },
  // Frameworks
  react: { name: 'React', category: 'framework' },
  reactjs: { name: 'React', category: 'framework' },
  'react-dom': { name: 'React', category: 'framework' },
  next: { name: 'Next.js', category: 'framework' },
  nextjs: { name: 'Next.js', category: 'framework' },
  angular: { name: 'Angular', category: 'framework' },
  '@angular/core': { name: 'Angular', category: 'framework' },
  vue: { name: 'Vue', category: 'framework' },
  vuejs: { name: 'Vue', category: 'framework' },
  express: { name: 'Express', category: 'framework' },
  expressjs: { name: 'Express', category: 'framework' },
  django: { name: 'Django', category: 'framework' },
  flask: { name: 'Flask', category: 'framework' },
  fastapi: { name: 'FastAPI', category: 'framework' },
  'spring-boot': { name: 'Spring Boot', category: 'framework' },
  springboot: { name: 'Spring Boot', category: 'framework' },
  'spring-boot-starter-web': { name: 'Spring Boot', category: 'framework' },
  flutter: { name: 'Flutter', category: 'framework' },
  laravel: { name: 'Laravel', category: 'framework' },
  'laravel/framework': { name: 'Laravel', category: 'framework' },
  'tailwindcss': { name: 'Tailwind CSS', category: 'framework' },
  // Databases & ORMs
  pg: { name: 'PostgreSQL', category: 'database' },
  postgres: { name: 'PostgreSQL', category: 'database' },
  postgresql: { name: 'PostgreSQL', category: 'database' },
  psycopg2: { name: 'PostgreSQL', category: 'database' },
  mysql: { name: 'MySQL', category: 'database' },
  mysql2: { name: 'MySQL', category: 'database' },
  mongodb: { name: 'MongoDB', category: 'database' },
  mongoose: { name: 'MongoDB', category: 'database' },
  pymongo: { name: 'MongoDB', category: 'database' },
  redis: { name: 'Redis', category: 'database' },
  sqlite3: { name: 'SQLite', category: 'database' },
  prisma: { name: 'Prisma', category: 'tool' },
  '@prisma/client': { name: 'Prisma', category: 'tool' },
  sqlalchemy: { name: 'SQLAlchemy', category: 'library' },
  // ML / CV / Tools
  tensorflow: { name: 'TensorFlow', category: 'library' },
  pytorch: { name: 'PyTorch', category: 'library' },
  torch: { name: 'PyTorch', category: 'library' },
  'scikit-learn': { name: 'scikit-learn', category: 'library' },
  opencv: { name: 'OpenCV', category: 'library' },
  'opencv-python': { name: 'OpenCV', category: 'library' },
  pandas: { name: 'Pandas', category: 'library' },
  numpy: { name: 'NumPy', category: 'library' },
  docker: { name: 'Docker', category: 'tool' },
  node: { name: 'Node.js', category: 'tool' },
  nodejs: { name: 'Node.js', category: 'tool' },
  android: { name: 'Android', category: 'framework' },
}

const SKIP_HEADINGS = /^(license|contributing|contribution|installation|install|getting started|setup|usage|table of contents|contents|toc|acknowledgements?|credits|authors?|faq|roadmap|changelog|code of conduct|security|support|contact)$/i

function stripMarkdownNoise(raw: string): string {
  return raw
    // Strip HTML comments & scripts/styles completely
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    // Strip fenced code blocks
    .replace(/```[\s\S]*?```/g, '')
    .replace(/~~~[\s\S]*?~~~/g, '')
    // Strip markdown badge/image links
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    // Strip raw HTML tags (never render imported HTML)
    .replace(/<[^>]+>/g, ' ')
    // Replace markdown links with plain anchor text
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/|#)[^)]*\)/g, '$1')
    // Strip horizontal rules / decorative separators
    .replace(/^[ \t]*([-*_]){3,}[ \t]*$/gm, '')
    .replace(/\r\n/g, '\n')
}

function cleanBullet(line: string): string {
  return line
    .replace(/^[-*+]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface ParsedReadmeData {
  description: string | null
  problemStatement: string | null
  objectives: string[]
  features: string[]
  outcomes: string[]
}

/**
 * Deterministic, safe Markdown / plain-text README extractor.
 * Never renders raw HTML, never invents missing facts, preserves Unicode text.
 */
export function extractFromReadme(rawMarkdown: string | null | undefined): ParsedReadmeData {
  const empty: ParsedReadmeData = {
    description: null,
    problemStatement: null,
    objectives: [],
    features: [],
    outcomes: [],
  }
  if (!rawMarkdown) return empty
  const truncated = rawMarkdown.slice(0, MAX_README_BYTES)
  const cleaned = stripMarkdownNoise(truncated)

  const sections: Array<{ heading: string; lines: string[] }> = []
  let currentHeading = '__intro__'
  let currentLines: string[] = []

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim()
    const headingMatch = /^#{1,6}\s+(.+?)\s*#*$/.exec(line)
    if (headingMatch) {
      if (currentLines.length > 0) {
        sections.push({ heading: currentHeading, lines: currentLines })
      }
      currentHeading = headingMatch[1].trim()
      currentLines = []
      continue
    }
    if (!line) continue
    currentLines.push(line)
  }
  if (currentLines.length > 0) {
    sections.push({ heading: currentHeading, lines: currentLines })
  }

  let description: string | null = null
  let problemStatement: string | null = null
  const objectives: string[] = []
  const features: string[] = []
  const outcomes: string[] = []

  for (const sec of sections) {
    if (SKIP_HEADINGS.test(sec.heading)) continue
    const h = sec.heading.toLowerCase()
    const proseLines = sec.lines
      .filter((l) => !/^[-*+]\s+/.test(l) && !/^\d+[.)]\s+/.test(l))
      .map((l) => cleanBullet(l))
      .filter((l) => l.length >= 12)
    const bulletLines = sec.lines
      .filter((l) => /^[-*+]\s+/.test(l) || /^\d+[.)]\s+/.test(l))
      .map((l) => cleanBullet(l))
      .filter((l) => l.length >= 6 && l.length <= 180)

    if (!description && (h === '__intro__' || /^(overview|about|introduction|description)$/.test(h))) {
      const candidate = proseLines.join(' ').replace(/\s+/g, ' ').trim()
      if (candidate.length >= 20) {
        description = candidate.slice(0, 600)
      }
    } else if (!problemStatement && /problem\s*statement|problem$/.test(h)) {
      const candidate = proseLines.join(' ').replace(/\s+/g, ' ').trim()
      if (candidate.length >= 15) {
        problemStatement = candidate.slice(0, 500)
      }
    } else if (/objective|goal/.test(h)) {
      for (const b of bulletLines) {
        if (objectives.length < MAX_OBJECTIVES && !objectives.includes(b)) objectives.push(b)
      }
    } else if (/feature|key feature|capabilit/.test(h)) {
      for (const b of bulletLines) {
        if (features.length < MAX_FEATURES && !features.includes(b)) features.push(b)
      }
    } else if (/outcome|result/.test(h)) {
      for (const b of bulletLines) {
        if (outcomes.length < MAX_OBJECTIVES && !outcomes.includes(b)) outcomes.push(b)
      }
    }
  }

  return { description, problemStatement, objectives, features, outcomes }
}

function registerTech(
  map: Map<string, DetectedTechnology>,
  rawToken: string,
  source: ExtractionSource,
): void {
  const key = rawToken.trim().toLowerCase()
  const match = TECH_ALIASES[key]
  if (!match) return
  if (!map.has(match.name) && map.size < MAX_TECHS) {
    map.set(match.name, { name: match.name, category: match.category, source })
  }
}

/**
 * Deterministic, bounded technology detection from GitHub languages and allowlisted manifests.
 * Safely tolerates malformed JSON, TOML, XML, YAML without external entity resolution.
 */
export function detectTechnologies(
  languages: Record<string, number>,
  manifests: Record<string, string>,
): DetectedTechnology[] {
  const found = new Map<string, DetectedTechnology>()

  for (const lang of Object.keys(languages)) {
    registerTech(found, lang, 'GITHUB_LANGUAGES')
  }

  // package.json
  if (manifests['package.json']) {
    try {
      const parsed = JSON.parse(manifests['package.json'].slice(0, MAX_MANIFEST_BYTES)) as {
        dependencies?: Record<string, unknown>
        devDependencies?: Record<string, unknown>
      }
      for (const dep of [
        ...Object.keys(parsed.dependencies ?? {}),
        ...Object.keys(parsed.devDependencies ?? {}),
      ]) {
        registerTech(found, dep, 'DEPENDENCY_MANIFEST')
      }
    } catch {
      // Malformed JSON ignored safely
    }
  }

  // requirements.txt
  if (manifests['requirements.txt']) {
    for (const line of manifests['requirements.txt'].slice(0, MAX_MANIFEST_BYTES).split('\n')) {
      const clean = line.split('#')[0]?.trim()
      if (!clean) continue
      const pkg = clean.split(/[=<>~![;\s]/)[0]?.trim()
      if (pkg) registerTech(found, pkg, 'DEPENDENCY_MANIFEST')
    }
  }

  // pyproject.toml
  if (manifests['pyproject.toml']) {
    const content = manifests['pyproject.toml'].slice(0, MAX_MANIFEST_BYTES).toLowerCase()
    for (const key of ['django', 'flask', 'fastapi', 'tensorflow', 'pytorch', 'torch', 'scikit-learn', 'opencv-python', 'pandas', 'numpy', 'sqlalchemy', 'psycopg2', 'pymongo']) {
      if (new RegExp(`\\b${key.replace('-', '[-_]')}\\b`).test(content)) {
        registerTech(found, key, 'DEPENDENCY_MANIFEST')
      }
    }
  }

  // pom.xml (regex-only, NEVER XML DOM parsing with external entities)
  if (manifests['pom.xml']) {
    const content = manifests['pom.xml'].slice(0, MAX_MANIFEST_BYTES)
    if (!/<!DOCTYPE/i.test(content) && !/<!ENTITY/i.test(content)) {
      if (/spring-boot/i.test(content)) registerTech(found, 'spring-boot', 'DEPENDENCY_MANIFEST')
      if (/postgresql/i.test(content)) registerTech(found, 'postgresql', 'DEPENDENCY_MANIFEST')
      if (/mysql/i.test(content)) registerTech(found, 'mysql', 'DEPENDENCY_MANIFEST')
      if (/mongodb/i.test(content)) registerTech(found, 'mongodb', 'DEPENDENCY_MANIFEST')
    }
  }

  // build.gradle / build.gradle.kts
  const gradle = manifests['build.gradle'] ?? manifests['build.gradle.kts']
  if (gradle) {
    const text = gradle.slice(0, MAX_MANIFEST_BYTES)
    if (/org\.springframework\.boot/i.test(text)) registerTech(found, 'spring-boot', 'DEPENDENCY_MANIFEST')
    if (/kotlin/i.test(text)) registerTech(found, 'kotlin', 'DEPENDENCY_MANIFEST')
    if (/com\.android\./i.test(text)) registerTech(found, 'android', 'DEPENDENCY_MANIFEST')
  }

  // pubspec.yaml
  if (manifests['pubspec.yaml']) {
    const text = manifests['pubspec.yaml'].slice(0, MAX_MANIFEST_BYTES)
    if (/\bflutter:/i.test(text)) registerTech(found, 'flutter', 'DEPENDENCY_MANIFEST')
    if (/\bdart\b/i.test(text)) registerTech(found, 'dart', 'DEPENDENCY_MANIFEST')
  }

  // go.mod
  if (manifests['go.mod']) {
    registerTech(found, 'go', 'DEPENDENCY_MANIFEST')
    const text = manifests['go.mod'].slice(0, MAX_MANIFEST_BYTES)
    if (/pgx|lib\/pq/i.test(text)) registerTech(found, 'postgresql', 'DEPENDENCY_MANIFEST')
    if (/mongo-driver/i.test(text)) registerTech(found, 'mongodb', 'DEPENDENCY_MANIFEST')
    if (/go-redis/i.test(text)) registerTech(found, 'redis', 'DEPENDENCY_MANIFEST')
  }

  // Cargo.toml
  if (manifests['Cargo.toml']) {
    registerTech(found, 'rust', 'DEPENDENCY_MANIFEST')
  }

  // composer.json
  if (manifests['composer.json']) {
    try {
      const parsed = JSON.parse(manifests['composer.json'].slice(0, MAX_MANIFEST_BYTES)) as {
        require?: Record<string, unknown>
      }
      for (const dep of Object.keys(parsed.require ?? {})) {
        registerTech(found, dep, 'DEPENDENCY_MANIFEST')
      }
    } catch {
      // Malformed JSON ignored safely
    }
  }

  // Dockerfile
  if (manifests['Dockerfile']) {
    registerTech(found, 'docker', 'DEPENDENCY_MANIFEST')
  }

  // prisma/schema.prisma
  if (manifests['prisma/schema.prisma']) {
    registerTech(found, 'prisma', 'DEPENDENCY_MANIFEST')
    const text = manifests['prisma/schema.prisma'].slice(0, MAX_MANIFEST_BYTES)
    if (/provider\s*=\s*"postgresql"/i.test(text)) registerTech(found, 'postgresql', 'DEPENDENCY_MANIFEST')
    if (/provider\s*=\s*"mysql"/i.test(text)) registerTech(found, 'mysql', 'DEPENDENCY_MANIFEST')
    if (/provider\s*=\s*"mongodb"/i.test(text)) registerTech(found, 'mongodb', 'DEPENDENCY_MANIFEST')
    if (/provider\s*=\s*"sqlite"/i.test(text)) registerTech(found, 'sqlite3', 'DEPENDENCY_MANIFEST')
  }

  return [...found.values()]
}

export function normalizeGitHubRepoUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    if (u.hostname.toLowerCase() !== 'github.com' && u.hostname.toLowerCase() !== 'www.github.com') {
      return null
    }
    const parts = u.pathname.replace(/\.git$/i, '').split('/').filter(Boolean)
    if (parts.length < 2) return null
    return `https://github.com/${parts[0].toLowerCase()}/${parts[1].toLowerCase()}`
  } catch {
    return null
  }
}

export type FieldSyncDecision =
  | 'UNCHANGED'
  | 'GITHUB_UPDATED'
  | 'USER_MODIFIED_PRESERVE'
  | 'CONFLICT_REVIEW'

export interface FieldComparison<T> {
  decision: FieldSyncDecision
  current: T
  previous: T
  latest: T
}

/**
 * Part H: 3-way field-level comparison for intelligent synchronization.
 * Never clears an existing Attainly value when GitHub returns null/empty.
 */
export function compareProjectField(
  current: string | null,
  previous: string | null,
  latest: string | null,
): FieldComparison<string | null> {
  const c = current?.trim() || null
  const p = previous?.trim() || null
  const l = latest?.trim() || null

  if (!l) return { decision: 'UNCHANGED', current: c, previous: p, latest: l }
  if (c === l) return { decision: 'UNCHANGED', current: c, previous: p, latest: l }

  const userChanged = c !== p
  const githubChanged = l !== p

  if (!userChanged && githubChanged) {
    return { decision: 'GITHUB_UPDATED', current: c, previous: p, latest: l }
  }
  if (userChanged && !githubChanged) {
    return { decision: 'USER_MODIFIED_PRESERVE', current: c, previous: p, latest: l }
  }
  return { decision: 'CONFLICT_REVIEW', current: c, previous: p, latest: l }
}

async function safeGitHubJsonFetch(
  url: string,
  accessToken: string,
  maxBytes: number,
): Promise<unknown | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      redirect: 'error',
      signal: controller.signal,
    })
    if (!res.ok || !res.body) return null

    // Part K: Bounded streaming byte consumption with early abort.
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let received = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        received += value.byteLength
        if (received > maxBytes) {
          await reader.cancel().catch(() => undefined)
          return null
        }
        chunks.push(value)
      }
    }
    const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)))
    return JSON.parse(merged.toString('utf8')) as unknown
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export function buildExtractionResult(input: {
  repo: GitHubRepoRecord
  languages: Record<string, number>
  readmeMarkdown: string | null
  manifests: Record<string, string>
  warnings?: string[]
}): RepositoryExtractionResult {
  const parsedReadme = extractFromReadme(input.readmeMarkdown)
  const technologies = detectTechnologies(input.languages, input.manifests)
  const warnings = [...(input.warnings ?? [])]

  const titleText = input.repo.name
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())

  const descriptionText = parsedReadme.description ?? input.repo.description?.trim() ?? null
  const descriptionSource: ExtractionSource = parsedReadme.description
    ? 'README'
    : 'GITHUB_METADATA'

  if (!descriptionText) {
    warnings.push('No README overview or GitHub description found — enter a concise summary manually.')
  }

  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        name: input.repo.name,
        updatedAt: input.repo.updatedAt,
        description: descriptionText,
        langs: Object.keys(input.languages).sort(),
        techs: technologies.map((t) => t.name).sort(),
      }),
    )
    .digest('hex')
    .slice(0, 16)

  return {
    repoId: input.repo.id.toString(),
    repoName: input.repo.name,
    fingerprint,
    title: {
      value: titleText,
      source: 'GITHUB_METADATA',
      confidence: 'HIGH',
      inferred: false,
      requiresConfirmation: false,
      warnings: [],
    },
    description: {
      value: descriptionText,
      source: descriptionSource,
      confidence: descriptionText ? (parsedReadme.description ? 'HIGH' : 'MEDIUM') : 'LOW',
      inferred: false,
      requiresConfirmation: true,
      warnings: descriptionText ? [] : ['No description available from GitHub.'],
    },
    problemStatement: {
      value: parsedReadme.problemStatement,
      source: 'README',
      confidence: parsedReadme.problemStatement ? 'MEDIUM' : 'LOW',
      inferred: false,
      requiresConfirmation: true,
      warnings: [],
    },
    objectives: {
      value: parsedReadme.objectives,
      source: 'README',
      confidence: parsedReadme.objectives.length > 0 ? 'MEDIUM' : 'LOW',
      inferred: false,
      requiresConfirmation: true,
      warnings: [],
    },
    features: {
      value: parsedReadme.features,
      source: 'README',
      confidence: parsedReadme.features.length > 0 ? 'MEDIUM' : 'LOW',
      inferred: false,
      requiresConfirmation: true,
      warnings: [],
    },
    outcomes: {
      value: parsedReadme.outcomes,
      source: 'README',
      confidence: parsedReadme.outcomes.length > 0 ? 'LOW' : 'LOW',
      inferred: false,
      requiresConfirmation: true,
      warnings: parsedReadme.outcomes.length > 0 ? ['Verify documented outcomes before saving.'] : [],
    },
    technologies,
    topics: {
      value: input.repo.topics.slice(0, 10),
      source: 'GITHUB_METADATA',
      confidence: 'MEDIUM',
      inferred: false,
      requiresConfirmation: true,
      warnings: [],
    },
    repositoryUrl: {
      value: input.repo.htmlUrl,
      source: 'GITHUB_METADATA',
      confidence: 'HIGH',
      inferred: false,
      requiresConfirmation: false,
      warnings: [],
    },
    liveDemoUrl: {
      value: sanitizeHomepageUrl(input.repo.homepage),
      source: 'REPOSITORY_CONFIGURATION',
      confidence: input.repo.homepage ? 'MEDIUM' : 'LOW',
      inferred: false,
      requiresConfirmation: true,
      warnings: [],
    },
    createdAt: null,
    updatedAt: input.repo.updatedAt,
    warnings,
  }
}

/**
 * Fetches official Languages API, README API, and bounded allowlisted manifest files
 * strictly from the authenticated GitHub API origin.
 */
export async function extractGitHubRepositoryDetails(input: {
  apiBaseUrl: string
  accessToken: string
  repo: GitHubRepoRecord
}): Promise<RepositoryExtractionResult> {
  const [owner, name] = input.repo.fullName.split('/')
  if (!owner || !name) {
    return buildExtractionResult({
      repo: input.repo,
      languages: {},
      readmeMarkdown: null,
      manifests: {},
      warnings: ['Repository full name unavailable; using basic metadata only.'],
    })
  }

  let totalBytes = 0
  const warnings: string[] = []

  const langsJson = await safeGitHubJsonFetch(
    `${input.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/languages`,
    input.accessToken,
    32 * 1024,
  )
  const languages: Record<string, number> =
    langsJson && typeof langsJson === 'object' && !Array.isArray(langsJson)
      ? (langsJson as Record<string, number>)
      : {}

  let readmeMarkdown: string | null = null
  const readmeJson = (await safeGitHubJsonFetch(
    `${input.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/readme`,
    input.accessToken,
    MAX_README_BYTES * 2,
  )) as { content?: string; encoding?: string; type?: string } | null
  if (readmeJson?.type === 'file' && readmeJson.encoding === 'base64' && typeof readmeJson.content === 'string') {
    const decoded = Buffer.from(readmeJson.content, 'base64').toString('utf8')
    if (decoded.length <= MAX_README_BYTES && totalBytes + decoded.length <= MAX_TOTAL_BYTES) {
      readmeMarkdown = decoded
      totalBytes += decoded.length
    } else {
      warnings.push('README exceeded safe size limit and was truncated for extraction.')
      readmeMarkdown = decoded.slice(0, MAX_README_BYTES)
    }
  }

  const manifests: Record<string, string> = {}
  // Fetch allowlisted manifest files with bounded total bytes (never follows symlinks/submodules).
  for (const filePath of ALLOWED_MANIFEST_FILES) {
    if (totalBytes >= MAX_TOTAL_BYTES) break
    const fileJson = (await safeGitHubJsonFetch(
      `${input.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${filePath}`,
      input.accessToken,
      MAX_MANIFEST_BYTES * 2,
    )) as { content?: string; encoding?: string; type?: string } | null
    if (
      fileJson?.type === 'file' &&
      fileJson.encoding === 'base64' &&
      typeof fileJson.content === 'string'
    ) {
      const decoded = Buffer.from(fileJson.content, 'base64').toString('utf8')
      if (decoded.length <= MAX_MANIFEST_BYTES && totalBytes + decoded.length <= MAX_TOTAL_BYTES) {
        manifests[filePath] = decoded
        totalBytes += decoded.length
      }
    }
  }

  return buildExtractionResult({
    repo: input.repo,
    languages,
    readmeMarkdown,
    manifests,
    warnings,
  })
}
