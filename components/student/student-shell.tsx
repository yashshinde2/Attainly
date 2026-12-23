'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { performCentralizedLogout } from '@/lib/client-logout'
import {
  Bell,
  BookOpen,
  Briefcase,
  CalendarDays,
  ChevronDown,
  FileBadge,
  FileText,
  FlaskConical,
  FolderOpen,
  Home,
  Layers,
  LogOut,
  Plus,
  Search,
  Settings2,
  Award,
  UserCircle,
  X,
} from 'lucide-react'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { clearAllAttainlyDrafts } from '@/components/shared/smart-evidence-uploader'
import { InstallPrompt } from '@/components/install-prompt'
import { ThemeToggle } from '@/components/theme-toggle'
import type { NavGroupConfig, NavItemConfig } from '@/lib/portal-navigation'
import styles from './Student.module.css'

const StudentShellContext = createContext(false)

export function useStudentShellActive(): boolean {
  return useContext(StudentShellContext)
}

async function purgeSensitiveRuntimeCaches() {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const names = await window.caches.keys()
      await Promise.all(
        names
          .filter((name) => !name.includes('static') && !name.includes('image') && !name.includes('font'))
          .map((name) => window.caches.delete(name)),
      )
    }
  } catch {
    // Non-fatal
  }
}

const PORTFOLIO_HREFS = new Set([
  '/student/achievements',
  '/student/certifications',
  '/student/projects',
  '/student/research',
  '/student/career',
  '/student/documents',
  '/student/resume',
  '/student/profile',
])

const CREATE_TARGETS = [
  { label: 'Achievement', href: '/student/achievements', hint: 'Hackathons, awards & competitions' },
  { label: 'Certification or skill', href: '/student/certifications', hint: 'Credentials & expiry tracking' },
  { label: 'Project or internship', href: '/student/projects', hint: 'Work experience & builds' },
  { label: 'Research or patent', href: '/student/research', hint: 'Papers, patents & grants' },
  { label: 'Semester result', href: '/student/academics', hint: 'SGPA / CGPA & backlog records' },
  { label: 'Upload document', href: '/student/documents', hint: 'Institutional vault & verification' },
]

export interface StudentShellProps {
  navGroups: NavGroupConfig[]
  institutionName: string
  userName: string
  userEmail: string
  roleLabel: string
  academicYearLabel: string | null
  children: ReactNode
}

export function StudentShell({
  navGroups,
  institutionName,
  userName,
  userEmail,
  roleLabel,
  academicYearLabel,
  children,
}: StudentShellProps) {
  const pathname = usePathname()
  const router = useRouter()

  const [activeMenu, setActiveMenu] = useState<'portfolio' | 'add' | 'profile' | 'search' | null>(null)
  const [globalSearch, setGlobalSearch] = useState('')
  const [searchResults, setSearchResults] = useState<
    Array<{ id: string; category: string; title: string; subtitle: string; href: string }>
  >([])
  const searchSeqRef = useRef(0)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const allItems: NavItemConfig[] = navGroups.flatMap((g) => g.items)
  const permittedHrefs = new Set(allItems.map((i) => i.href))
  const portfolioItems = allItems.filter((i) => PORTFOLIO_HREFS.has(i.href))
  const hasCourses = permittedHrefs.has('/student/courses')
  const hasEvents = permittedHrefs.has('/student/events')
  const hasResponsibilities = permittedHrefs.has('/responsibilities')
  const createItems = CREATE_TARGETS.filter((t) => permittedHrefs.has(t.href))

  useEffect(() => {
    setActiveMenu(null)
  }, [pathname])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveMenu(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    const q = globalSearch.trim()
    if (q.length < 2) {
      setSearchResults([])
      return
    }
    const seq = ++searchSeqRef.current
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
        if (res.ok && seq === searchSeqRef.current) {
          const json = (await res.json()) as { results: typeof searchResults }
          if (seq === searchSeqRef.current) {
            setSearchResults(json.results ?? [])
          }
        }
      } catch {
        // Ignore aborted or transient search errors
      }
    }, 220)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [globalSearch])

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const q = globalSearch.trim()
    if (!q) return
    setActiveMenu(null)
    router.push(`/student/documents?q=${encodeURIComponent(q)}`)
  }

  const initials =
    userName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? '')
      .join('') || 'ST'

  const isHomeActive = pathname === '/student'
  const isAcademicsActive =
    pathname.startsWith('/student/academics') || pathname.startsWith('/student/courses')
  const isPortfolioActive = Array.from(PORTFOLIO_HREFS).some((h) => pathname.startsWith(h))
  const isEventsActive = pathname.startsWith('/student/events')

  const showDemoBanner =
    institutionName.includes('D. Y. Patil School of Engineering and Management') ||
    process.env.NEXT_PUBLIC_ATTAINLY_DEMO_MODE === 'true'

  return (
    <StudentShellContext.Provider value={true}>
      <div className={styles.workspace}>
        <header className="sticky top-0 z-40 border-b border-[var(--stroke)] bg-[var(--surface)]">
          <div className="mx-auto flex h-[64px] w-[min(1176px,92%)] items-center gap-2 min-[871px]:h-[76px] min-[871px]:gap-6">
            <Link
              href="/student"
              prefetch={false}
              className="flex shrink-0 items-center gap-2 text-[20px] font-bold tracking-[-0.04em] text-[var(--ink)] dark:text-[#f3f5ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] rounded-lg min-[871px]:gap-2.5 min-[871px]:text-[25px]"
            >
              <svg width="28" height="27" viewBox="0 0 36 34" aria-hidden="true" className="shrink-0 min-[871px]:h-[31px] min-[871px]:w-[32px]">
                <path fill="#ff5b33" d="M0 31 15 3Q18 -2 21 3L36 31H25L18 16 10 31Z" />
                <path fill="#ce391a" d="m18 16 7 15H10Z" />
                <path fill="#ffffff" d="M10 31h15l-11-7Z" />
              </svg>
              <span>Attainly</span>
            </Link>

            {/* Desktop Horizontal Navigation */}
            <nav aria-label="Student portal navigation" className="hidden h-full items-center gap-6 min-[871px]:flex">
              <Link
                href="/student"
                prefetch={false}
                onMouseEnter={() => router.prefetch('/student')}
                onFocus={() => router.prefetch('/student')}
                aria-current={isHomeActive ? 'page' : undefined}
                className={`relative flex h-full items-center text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
                  isHomeActive ? 'text-foreground' : 'text-[var(--subtle)] hover:text-foreground'
                }`}
              >
                Home
                {isHomeActive && (
                  <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t bg-[#ff6036]" aria-hidden="true" />
                )}
              </Link>

              <Link
                href="/student/academics"
                prefetch={false}
                onMouseEnter={() => router.prefetch('/student/academics')}
                onFocus={() => router.prefetch('/student/academics')}
                aria-current={isAcademicsActive ? 'page' : undefined}
                className={`relative flex h-full items-center text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
                  isAcademicsActive ? 'text-foreground' : 'text-[var(--subtle)] hover:text-foreground'
                }`}
              >
                Academics
                {isAcademicsActive && (
                  <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t bg-[#ff6036]" aria-hidden="true" />
                )}
              </Link>

              <div className="relative h-full flex items-center">
                <button
                  type="button"
                  aria-expanded={activeMenu === 'portfolio'}
                  aria-haspopup="menu"
                  onClick={() => setActiveMenu((m) => (m === 'portfolio' ? null : 'portfolio'))}
                  className={`relative flex h-full items-center gap-1.5 text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
                    isPortfolioActive ? 'text-foreground' : 'text-[var(--subtle)] hover:text-foreground'
                  }`}
                >
                  <span>Portfolio</span>
                  <ChevronDown size={15} aria-hidden="true" />
                  {isPortfolioActive && (
                    <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t bg-[#ff6036]" aria-hidden="true" />
                  )}
                </button>

                {activeMenu === 'portfolio' && (
                  <div
                    role="menu"
                    className="absolute left-0 top-[calc(100%+6px)] z-50 w-72 rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] p-2 shadow-xl"
                  >
                    {portfolioItems.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        prefetch={false}
                        role="menuitem"
                        onMouseEnter={() => router.prefetch(item.href)}
                        onClick={() => setActiveMenu(null)}
                        className={`flex min-h-[44px] items-center rounded-xl px-3 py-2 text-[15px] font-medium transition ${
                          pathname.startsWith(item.href)
                            ? 'bg-[var(--pale)] font-semibold text-[var(--focus)]'
                            : 'text-[var(--ink)] hover:bg-[var(--canvas)]'
                        }`}
                      >
                        {item.label}
                      </Link>
                    ))}
                    {hasCourses && (
                      <Link
                        href="/student/courses"
                        prefetch={false}
                        role="menuitem"
                        onClick={() => setActiveMenu(null)}
                        className="mt-1 flex min-h-[44px] items-center border-t border-[var(--stroke)] px-3 py-2 text-[15px] font-medium text-[var(--ink)] hover:bg-[var(--canvas)]"
                      >
                        Enrolled Courses
                      </Link>
                    )}
                  </div>
                )}
              </div>

              {hasEvents && (
                <Link
                  href="/student/events"
                  prefetch={false}
                  onMouseEnter={() => router.prefetch('/student/events')}
                  onFocus={() => router.prefetch('/student/events')}
                  aria-current={isEventsActive ? 'page' : undefined}
                  className={`relative flex h-full items-center text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
                    isEventsActive ? 'text-foreground' : 'text-[var(--subtle)] hover:text-foreground'
                  }`}
                >
                  Events
                  {isEventsActive && (
                    <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t bg-[#ff6036]" aria-hidden="true" />
                  )}
                </Link>
              )}
              {hasResponsibilities && (
                <Link
                  href="/responsibilities"
                  prefetch={false}
                  onMouseEnter={() => router.prefetch('/responsibilities')}
                  onFocus={() => router.prefetch('/responsibilities')}
                  aria-current={pathname.startsWith('/responsibilities') ? 'page' : undefined}
                  className={`relative flex h-full items-center text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${
                    pathname.startsWith('/responsibilities') ? 'text-foreground' : 'text-[var(--subtle)] hover:text-foreground'
                  }`}
                >
                  Responsibilities
                  {pathname.startsWith('/responsibilities') && (
                    <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t bg-[#ff6036]" aria-hidden="true" />
                  )}
                </Link>
              )}
            </nav>

            {/* Right Utility Bar */}
            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
              {academicYearLabel && (
                <span className="hidden rounded-full border border-[var(--stroke)] bg-[var(--canvas)] px-3 py-1 text-[13px] font-medium text-[var(--subtle)] xl:inline-flex">
                  AY {academicYearLabel}
                </span>
              )}

              <button
                type="button"
                aria-label="Search documents and records"
                aria-expanded={activeMenu === 'search'}
                onClick={() => {
                  setActiveMenu((m) => (m === 'search' ? null : 'search'))
                  setTimeout(() => searchInputRef.current?.focus(), 40)
                }}
                className="flex min-h-10 min-w-10 items-center justify-center rounded-xl text-[var(--ink)] dark:text-[#f3f5ff] hover:bg-[var(--canvas)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] sm:min-h-11 sm:min-w-11"
              >
                <Search size={18} aria-hidden="true" />
              </button>

              <Link
                href="/student/notifications"
                prefetch={false}
                aria-label="Notifications"
                title="Notifications"
                className="relative flex min-h-10 min-w-10 items-center justify-center rounded-xl text-[var(--ink)] dark:text-[#f3f5ff] hover:bg-[var(--canvas)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] sm:min-h-11 sm:min-w-11"
              >
                <Bell size={18} aria-hidden="true" />
              </Link>

              <div className="hidden sm:block">
                <InstallPrompt compact />
              </div>
              <ThemeToggle />

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setActiveMenu((m) => (m === 'profile' ? null : 'profile'))}
                  aria-label="Account menu"
                  aria-expanded={activeMenu === 'profile'}
                  aria-haspopup="menu"
                  className="flex size-10 items-center justify-center rounded-full bg-[#dce4ff] text-xs font-bold text-[#23368a] transition hover:bg-[#c3d1fe] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] dark:bg-[#293458] dark:text-[#dbe4ff] sm:size-11 sm:text-sm"
                >
                  {initials}
                </button>

                {activeMenu === 'profile' && (
                  <div
                    role="menu"
                    className="absolute right-0 top-[calc(100%+8px)] z-50 w-64 rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] p-2 shadow-xl"
                  >
                    <div className="border-b border-[var(--stroke)] px-3 py-2.5">
                      <p className="truncate text-[15px] font-semibold text-[var(--ink)]">{userName}</p>
                      <p className="truncate text-[13px] text-[var(--subtle)]">{userEmail}</p>
                      <p className="mt-1 truncate text-[12px] font-medium text-[var(--subtle)]">{institutionName}</p>
                    </div>
                    <div className="mt-1 space-y-0.5">
                      <Link
                        href="/student/profile"
                        prefetch={false}
                        role="menuitem"
                        onClick={() => setActiveMenu(null)}
                        className="flex min-h-[44px] items-center gap-2 rounded-xl px-3 py-2 text-[15px] font-medium text-[var(--ink)] hover:bg-[var(--canvas)]"
                      >
                        <UserCircle size={16} aria-hidden="true" /> My Profile
                      </Link>
                      <Link
                        href="/student/notifications"
                        prefetch={false}
                        role="menuitem"
                        onClick={() => setActiveMenu(null)}
                        className="flex min-h-[44px] items-center gap-2 rounded-xl px-3 py-2 text-[15px] font-medium text-[var(--ink)] hover:bg-[var(--canvas)]"
                      >
                        <Bell size={16} aria-hidden="true" /> Notifications
                      </Link>
                      <Link
                        href="/"
                        prefetch={false}
                        role="menuitem"
                        onClick={() => setActiveMenu(null)}
                        className="flex min-h-[44px] items-center gap-2 rounded-xl px-3 py-2 text-[15px] font-medium text-[var(--ink)] hover:bg-[var(--canvas)]"
                      >
                        <Settings2 size={16} aria-hidden="true" /> Attainly Home ({roleLabel})
                      </Link>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setActiveMenu(null)
                          void performCentralizedLogout({ reason: 'manual' })
                        }}
                        className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[15px] font-medium text-destructive hover:bg-destructive/10"
                      >
                        <LogOut size={16} aria-hidden="true" /> Sign out
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="relative hidden min-[871px]:block">
                <button
                  type="button"
                  aria-expanded={activeMenu === 'add'}
                  aria-haspopup="menu"
                  onClick={() => setActiveMenu((m) => (m === 'add' ? null : 'add'))}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--ink)] px-4 text-[15px] font-semibold text-[var(--surface)] shadow-sm transition hover:bg-[#394edb] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
                >
                  <Plus size={17} aria-hidden="true" />
                  <span>Add record</span>
                </button>

                {activeMenu === 'add' && (
                  <div
                    role="menu"
                    className="absolute right-0 top-[calc(100%+8px)] z-50 w-72 rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] p-2 shadow-xl"
                  >
                    {createItems.map((c) => (
                      <Link
                        key={c.href}
                        href={c.href}
                        prefetch={false}
                        role="menuitem"
                        onClick={() => setActiveMenu(null)}
                        className="block rounded-xl px-3 py-2.5 hover:bg-[var(--canvas)]"
                      >
                        <div className="text-[15px] font-semibold text-[var(--ink)]">{c.label}</div>
                        <div className="text-[13px] text-[var(--subtle)]">{c.hint}</div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Expandable Search Bar */}
          {activeMenu === 'search' && (
            <div className="border-t border-[var(--stroke)] bg-[var(--surface)] py-3">
              <div className="mx-auto w-[min(1176px,92%)]">
                <form onSubmit={handleSearchSubmit} className="relative flex items-center gap-2">
                  <Search size={18} className="pointer-events-none absolute left-3.5 text-[var(--subtle)]" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={globalSearch}
                    onChange={(e) => setGlobalSearch(e.target.value)}
                    placeholder="Search my documents, achievements, or certifications…"
                    aria-label="Search my documents, achievements, or certifications"
                    className="min-h-[46px] w-full rounded-xl border border-[var(--stroke)] bg-[var(--canvas)] pl-11 pr-4 text-base text-[var(--ink)] outline-none focus-visible:border-[var(--focus)] focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
                  />
                  <button
                    type="button"
                    aria-label="Close search"
                    onClick={() => setActiveMenu(null)}
                    className="flex min-h-[46px] min-w-[46px] items-center justify-center rounded-xl border border-[var(--stroke)] text-[var(--subtle)] hover:bg-[var(--canvas)]"
                  >
                    <X size={18} />
                  </button>
                </form>
                {searchResults.length > 0 && (
                  <div className="mt-2 divide-y divide-[var(--stroke)] rounded-xl border border-[var(--stroke)] bg-[var(--surface)]">
                    {searchResults.map((r) => (
                      <Link
                        key={`${r.category}-${r.id}`}
                        href={r.href}
                        prefetch={false}
                        onClick={() => setActiveMenu(null)}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-[var(--canvas)]"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[15px] font-semibold text-[var(--ink)]">{r.title}</div>
                          <div className="truncate text-[13px] text-[var(--subtle)]">{r.subtitle}</div>
                        </div>
                        <span className="shrink-0 rounded-lg bg-[var(--pale)] px-2 py-0.5 text-xs font-semibold text-[var(--focus)]">
                          {r.category}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </header>

        {/* Main Content */}
        <main className={styles.content}>{children}</main>

        {/* Mobile Bottom Sheet for Portfolio / Add Record */}
        {(activeMenu === 'portfolio' || activeMenu === 'add') && (
          <div
            className="fixed inset-0 z-50 flex items-end bg-black/40 min-[871px]:hidden"
            role="dialog"
            aria-modal="true"
            aria-label={activeMenu === 'portfolio' ? 'Portfolio destinations' : 'Add record'}
            onClick={(e) => {
              if (e.target === e.currentTarget) setActiveMenu(null)
            }}
          >
            <div className="w-full rounded-t-[22px] bg-[var(--surface)] p-5 pb-[calc(24px+env(safe-area-inset-bottom))] shadow-2xl max-h-[82dvh] overflow-y-auto">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-bold text-[var(--ink)]">
                  {activeMenu === 'portfolio' ? 'Portfolio & records' : 'Add record'}
                </h2>
                <button
                  type="button"
                  aria-label="Close menu"
                  onClick={() => setActiveMenu(null)}
                  className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[var(--subtle)] hover:bg-[var(--canvas)]"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="space-y-1">
                {activeMenu === 'portfolio'
                  ? [
                      ...portfolioItems,
                      ...(hasCourses ? [{ label: 'Enrolled Courses', href: '/student/courses', iconKey: 'academics' as const }] : []),
                    ].map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        prefetch={false}
                        onClick={() => setActiveMenu(null)}
                        className={`flex min-h-[48px] items-center rounded-xl px-3.5 py-2.5 text-base font-medium ${
                          pathname.startsWith(item.href)
                            ? 'bg-[var(--pale)] font-semibold text-[var(--focus)]'
                            : 'text-[var(--ink)] hover:bg-[var(--canvas)]'
                        }`}
                      >
                        {item.label}
                      </Link>
                    ))
                  : createItems.map((c) => (
                      <Link
                        key={c.href}
                        href={c.href}
                        prefetch={false}
                        onClick={() => setActiveMenu(null)}
                        className="block rounded-xl px-3.5 py-3 hover:bg-[var(--canvas)]"
                      >
                        <div className="text-base font-semibold text-[var(--ink)]">{c.label}</div>
                        <div className="text-sm text-[var(--subtle)]">{c.hint}</div>
                      </Link>
                    ))}
              </div>
            </div>
          </div>
        )}

        {/* Mobile Fixed Bottom Bar */}
        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t border-[var(--stroke)] bg-[var(--surface)] py-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] min-[871px]:hidden"
        >
          <Link
            href="/student"
            prefetch={false}
            aria-current={isHomeActive ? 'page' : undefined}
            className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${
              isHomeActive ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'
            }`}
          >
            <Home size={19} aria-hidden="true" />
            <span>Home</span>
          </Link>

          <Link
            href="/student/academics"
            prefetch={false}
            aria-current={isAcademicsActive ? 'page' : undefined}
            className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${
              isAcademicsActive ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'
            }`}
          >
            <BookOpen size={19} aria-hidden="true" />
            <span>Academics</span>
          </Link>

          <button
            type="button"
            aria-label="Add record"
            aria-expanded={activeMenu === 'add'}
            onClick={() => setActiveMenu((m) => (m === 'add' ? null : 'add'))}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--ink)] text-[var(--surface)] shadow-sm"
          >
            <Plus size={22} aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-expanded={activeMenu === 'portfolio'}
            onClick={() => setActiveMenu((m) => (m === 'portfolio' ? null : 'portfolio'))}
            className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${
              isPortfolioActive ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'
            }`}
          >
            <Briefcase size={19} aria-hidden="true" />
            <span>Portfolio</span>
          </button>

          {hasEvents ? (
            <Link
              href="/student/events"
              prefetch={false}
              aria-current={isEventsActive ? 'page' : undefined}
              className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${
                isEventsActive ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'
              }`}
            >
              <CalendarDays size={19} aria-hidden="true" />
              <span>Events</span>
            </Link>
          ) : (
            <Link
              href="/student/profile"
              prefetch={false}
              aria-current={pathname.startsWith('/student/profile') ? 'page' : undefined}
              className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${
                pathname.startsWith('/student/profile') ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'
              }`}
            >
              <UserCircle size={19} aria-hidden="true" />
              <span>Profile</span>
            </Link>
          )}
        </nav>
      </div>
    </StudentShellContext.Provider>
  )
}
