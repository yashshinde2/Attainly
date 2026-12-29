/**
 * Maintainable deterministic skill extractor (Sprint 9.4.1).
 *
 * Extracts ONLY skills directly supported by document text or certificate title.
 * Never invents unrelated technologies (e.g. "Python (Basic)" -> ["Python"]).
 * Properly distinguishes Java vs JavaScript, C vs C++ vs C#, SQL vs NoSQL, etc.
 */

interface SkillPattern {
  canonical: string
  pattern: RegExp
}

const SKILL_DICTIONARY: ReadonlyArray<SkillPattern> = [
  // Multi-word and punctuation-sensitive languages FIRST (prevents partial collisions)
  { canonical: 'JavaScript', pattern: /\bjavascript\b|\bjs\b/i },
  { canonical: 'TypeScript', pattern: /\btypescript\b/i },
  { canonical: 'C++', pattern: /(?:^|[\s,;/(\-])c\+\+(?=$|[\s,;/)\-])/i },
  { canonical: 'C#', pattern: /(?:^|[\s,;/(\-])c#(?=$|[\s,;/)\-])/i },
  { canonical: 'NoSQL', pattern: /\bnosql\b/i },
  { canonical: 'REST API', pattern: /\brest(?:ful)?\s+apis?\b/i },
  { canonical: 'Node.js', pattern: /\bnode\.?\s*js\b/i },
  { canonical: 'Next.js', pattern: /\bnext\.?\s*js\b/i },
  { canonical: 'React', pattern: /\breact(?:\.js)?\b/i },
  { canonical: 'Angular', pattern: /\bangular\b/i },
  { canonical: 'Vue.js', pattern: /\bvue(?:\.js)?\b/i },
  { canonical: 'Python', pattern: /\bpython\b/i },
  { canonical: 'Java', pattern: /\bjava\b(?!\s*script)/i },
  { canonical: 'SQL', pattern: /\bsql\b(?!\s*no)/i },
  { canonical: 'PostgreSQL', pattern: /\bpostgres(?:ql)?\b/i },
  { canonical: 'MySQL', pattern: /\bmysql\b/i },
  { canonical: 'MongoDB', pattern: /\bmongodb\b/i },
  { canonical: 'HTML', pattern: /\bhtml5?\b/i },
  { canonical: 'CSS', pattern: /\bcss3?\b/i },
  { canonical: 'Problem Solving', pattern: /\bproblem\s+solving\b/i },
  { canonical: 'Data Structures', pattern: /\bdata\s+structures?\b/i },
  { canonical: 'Algorithms', pattern: /\balgorithms?\b/i },
  { canonical: 'Machine Learning', pattern: /\bmachine\s+learning\b/i },
  { canonical: 'Deep Learning', pattern: /\bdeep\s+learning\b/i },
  { canonical: 'Artificial Intelligence', pattern: /\bartificial\s+intelligence\b/i },
  { canonical: 'Data Science', pattern: /\bdata\s+science\b/i },
  { canonical: 'Data Analysis', pattern: /\bdata\s+anal(?:ysis|ytics)\b/i },
  { canonical: 'Cloud Computing', pattern: /\bcloud\s+computing\b|\bcloud\s+practitioner\b/i },
  { canonical: 'AWS', pattern: /\baws\b|\bamazon\s+web\s+services\b/i },
  { canonical: 'Azure', pattern: /\bazure\b/i },
  { canonical: 'Google Cloud', pattern: /\bgoogle\s+cloud\b|\bgcp\b/i },
  { canonical: 'Docker', pattern: /\bdocker\b/i },
  { canonical: 'Kubernetes', pattern: /\bkubernetes\b|\bk8s\b/i },
  { canonical: 'Git', pattern: /\bgit\b(?!\s*hub)/i },
  { canonical: 'GitHub', pattern: /\bgithub\b/i },
  { canonical: 'Linux', pattern: /\blinux\b/i },
  { canonical: 'Cyber Security', pattern: /\bcyber\s*security\b/i },
  { canonical: 'Computer Networking', pattern: /\bnetworking\b/i },
  { canonical: 'Microsoft Excel', pattern: /\b(?:microsoft\s+)?excel\b/i },
  { canonical: 'Power BI', pattern: /\bpower\s*bi\b/i },
  { canonical: 'Tableau', pattern: /\btableau\b/i },
  { canonical: 'UI/UX Design', pattern: /\bui\s*\/\s*ux\b|\buser\s+experience\s+design\b/i },
  { canonical: 'Figma', pattern: /\bfigma\b/i },
  { canonical: 'Android', pattern: /\bandroid\b/i },
  { canonical: 'Kotlin', pattern: /\bkotlin\b/i },
  { canonical: 'Swift', pattern: /\bswift\b/i },
  { canonical: 'Flutter', pattern: /\bflutter\b/i },
  { canonical: 'PHP', pattern: /\bphp\b/i },
  { canonical: 'Ruby', pattern: /\bruby\b/i },
  { canonical: 'Rust', pattern: /\brust\b/i },
  { canonical: 'Go', pattern: /\bgolang\b|\bgo\s+(?:programming|language|basic|intermediate|advanced)\b/i },
  { canonical: 'R', pattern: /\br\s+(?:programming|language|basic|intermediate|advanced)\b/i },
  { canonical: 'C', pattern: /(?:^|[\s,;/(\-])c(?=\s*\((?:basic|intermediate|advanced)\)|\s+programming\b)/i },
  { canonical: 'TensorFlow', pattern: /\btensorflow\b/i },
  { canonical: 'PyTorch', pattern: /\bpytorch\b/i },
  { canonical: 'Pandas', pattern: /\bpandas\b/i },
  { canonical: 'NumPy', pattern: /\bnumpy\b/i },
  { canonical: 'Django', pattern: /\bdjango\b/i },
  { canonical: 'Flask', pattern: /\bflask\b/i },
  { canonical: 'Spring Boot', pattern: /\bspring\s*boot\b/i },
  { canonical: 'GraphQL', pattern: /\bgraphql\b/i },
  { canonical: 'Redis', pattern: /\bredis\b/i },
  { canonical: 'DevOps', pattern: /\bdevops\b/i },
  { canonical: 'CI/CD', pattern: /\bci\s*\/\s*cd\b/i },
  { canonical: 'Terraform', pattern: /\bterraform\b/i },
  { canonical: 'Embedded Systems', pattern: /\bembedded\s+systems?\b/i },
  { canonical: 'IoT', pattern: /\binternet\s+of\s+things\b|\biot\b/i },
  { canonical: 'Robotics', pattern: /\brobotics\b/i },
  { canonical: 'Blockchain', pattern: /\bblockchain\b/i },
]

/**
 * Removes proficiency qualifiers such as "(Basic)", "(Intermediate)", "(Advanced)"
 * from a title string before skill matching.
 */
export function stripProficiencyQualifiers(title: string): string {
  return title
    .replace(/\(\s*(?:basic|intermediate|advanced|beginner|expert|foundation|foundations|fundamentals|level\s*\d+)\s*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Extracts normalized, deduplicated canonical skills explicitly mentioned in a
 * certificate title or explicit skill section.
 */
export function extractSkillsFromText(text: string): string[] {
  const cleaned = stripProficiencyQualifiers(text)
  if (!cleaned) return []

  // Also test original text for patterns like "C (Basic)" or "Go (Basic)"
  const found: string[] = []
  const seen = new Set<string>()

  for (const entry of SKILL_DICTIONARY) {
    if (seen.has(entry.canonical)) continue
    // Prevent "SQL" from falsely matching inside "NoSQL"
    if (entry.canonical === 'SQL') {
      const withoutNoSql = text.replace(/\bnosql\b/gi, '')
      if (!entry.pattern.test(withoutNoSql)) continue
    } else if (!entry.pattern.test(text) && !entry.pattern.test(cleaned)) {
      continue
    }
    seen.add(entry.canonical)
    found.push(entry.canonical)
  }

  return found
}
