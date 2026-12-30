'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  FlaskConical,
  Home,
  LayoutGrid,
  LogOut,
  Plus,
  Search,
  Settings2,
  UserCircle,
  UsersRound,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { SessionGuard } from '@/components/shared/session-guard'
import { performCentralizedLogout } from '@/lib/client-logout'
import { InstallPrompt } from '@/components/install-prompt'
import { ThemeToggle } from '@/components/theme-toggle'
import { AssistantTrigger } from '@/components/assistant/assistant-trigger'
import { AttainlyLogo } from '@/components/shared/attainly-logo'
import {
  PORTAL_META,
  filterCreateTargetsByPermittedHrefs,
  type CreateTargetConfig,
  type NavGroupConfig,
  type NavItemConfig,
  type PortalType,
} from '@/lib/portal-navigation'
import styles from './portal.module.css'

interface PortalTopItem {
  id: string
  label: string
  href?: string
  matchPrefixes: string[]
  menuItems?: Array<{ label: string; href: string }>
}

const CREATE_TARGETS: Record<PortalType, CreateTargetConfig[]> = {
  student: [
    { label: 'Achievement', href: '/student/achievements', hint: 'Hackathons, awards & competitions' },
    { label: 'Certification or skill', href: '/student/certifications', hint: 'Credentials & expiry tracking' },
    { label: 'Project or internship', href: '/student/projects', hint: 'Work experience & builds' },
    { label: 'Research or patent', href: '/student/research', hint: 'Papers, patents & grants' },
    { label: 'Semester result', href: '/student/academics', hint: 'SGPA / CGPA & backlog records' },
    { label: 'Upload document', href: '/student/documents', hint: 'Institutional vault & verification' },
  ],
  faculty: [
    { label: 'Teaching workload', href: '/faculty/experience', hint: 'Courses, divisions & weekly hours' },
    { label: 'Research publication', href: '/faculty/research', hint: 'Papers, DOIs, patents & grants' },
    { label: 'FDP / Workshop', href: '/faculty/development', hint: 'Professional development programs' },
    { label: 'Consultancy project', href: '/faculty/consultancy', hint: 'Industry projects & retainers' },
    { label: 'Institutional contribution', href: '/faculty/contributions', hint: 'Committees, governance & service' },
    { label: 'Qualification', href: '/faculty/qualifications', hint: 'Academic degrees & specializations' },
    { label: 'Upload document', href: '/faculty/documents', hint: 'Faculty evidence vault' },
  ],
  admin: [
    { label: 'Verification Center', href: '/admin/verifications', hint: 'Review pending student & faculty claims' },
    { label: 'Create or manage events', href: '/admin/events', hint: 'Campus events & attendance sync' },
    { label: 'Bulk Import', href: '/admin/imports', hint: 'Stage & confirm CSV/XLSX records' },
    { label: 'Users & Access', href: '/admin/people', hint: 'Provision student & faculty accounts' },
    { label: 'Grant Access', href: '/admin/access-management?tab=grant-new', permissionHref: '/admin/access-management', hint: 'Assign time-bound event or report access' },
    { label: 'Report Studio', href: '/admin/reports', hint: '20 accreditation & institutional reports' },
  ],
}

const WIDE_ADMIN_PREFIXES = [
  '/admin/students',
  '/admin/faculty',
  '/admin/verifications',
  '/admin/reports',
  '/admin/packages',
  '/admin/inspections',
  '/admin/imports',
  '/admin/access-management',
  '/admin/documents',
]

export interface PortalShellProps {
  portal: PortalType
  navGroups: NavGroupConfig[]
  institutionName: string
  userName: string
  userEmail: string
  roleLabel: string
  academicYearLabel: string | null
  children: ReactNode
}

export function PortalShell({
  portal,
  navGroups,
  institutionName,
  userName,
  userEmail,
  roleLabel,
  academicYearLabel,
  children,
}: PortalShellProps) {
  const pathname = usePathname()
  const router = useRouter()
  const meta = PORTAL_META[portal]
  // Menu links unmount as soon as they are clicked. Track the transition
  // in the persistent shell so the destination remains recoverable.
  const [pending, startNavigation] = useTransition()
  const [destination, setDestination] = useState('')
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    if (!pending) return
    const timer = window.setTimeout(() => setSlow(true), 5000)
    return () => window.clearTimeout(timer)
  }, [pending, destination])

  function navigate(href: string) {
    setSlow(false)
    setDestination(href)
    startNavigation(() => router.push(href))
  }

  // Next invokes onNavigate only for ordinary same-origin transitions.
  // Leave downloads, external URLs and modified clicks to the browser.
  function portalLink(href: string) {
    return {
      href,
      onNavigate(event: { preventDefault(): void }) {
        if (!href.startsWith('/') || href.startsWith('//')) return
        event.preventDefault()
        navigate(href)
      },
    }
  }

  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [isMobileViewport, setIsMobileViewport] = useState(false)
  const headerRef = useRef<HTMLElement>(null)
  const [globalSearch, setGlobalSearch] = useState('')
  const [searchResults, setSearchResults] = useState<
    Array<{ id: string; category: string; title: string; subtitle: string; href: string }>
  >([])
  const searchSeqRef = useRef(0)
  const searchCacheRef = useRef<
    Map<string, { ts: number; results: Array<{ id: string; category: string; title: string; subtitle: string; href: string }> }>
  >(new Map())
  const searchInputRef = useRef<HTMLInputElement>(null)
  const sheetPanelRef = useRef<HTMLDivElement>(null)
  const sheetCloseRef = useRef<HTMLButtonElement>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const prevMenuRef = useRef<string | null>(null)

  const allItems: NavItemConfig[] = navGroups.flatMap((g) => g.items)
  const permittedHrefs = new Set(allItems.map((i) => i.href))
  const createItems = filterCreateTargetsByPermittedHrefs(CREATE_TARGETS[portal], permittedHrefs)

  useEffect(() => {
    setOpenMenu(null)
  }, [pathname])

  useEffect(() => {
    const q = globalSearch.trim()
    if (q.length < 2) {
      setSearchResults([])
      return
    }
    const cacheKey = q.toLowerCase()
    const cached = searchCacheRef.current.get(cacheKey)
    if (cached && Date.now() - cached.ts < 30_000) {
      setSearchResults(cached.results)
      return
    }
    const seq = ++searchSeqRef.current
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
        if (res.ok && seq === searchSeqRef.current) {
          const json = (await res.json()) as { results: typeof searchResults }
          const items = json.results ?? []
          // Bounded in-memory per-tab cache (never persisted to browser storage)
          if (searchCacheRef.current.size >= 30) {
            const firstKey = searchCacheRef.current.keys().next().value
            if (firstKey) searchCacheRef.current.delete(firstKey)
          }
          searchCacheRef.current.set(cacheKey, { ts: Date.now(), results: items })
          if (seq === searchSeqRef.current) setSearchResults(items)
        }
      } catch {
        // Ignore aborted or transient search errors
      }
    }, 150)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [globalSearch])

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const q = globalSearch.trim()
    if (!q) return
    setOpenMenu(null)
    if (portal === 'admin') navigate(`/admin/students?q=${encodeURIComponent(q)}`)
    else if (portal === 'student') navigate(`/student/documents?q=${encodeURIComponent(q)}`)
    else navigate(`/faculty/documents?q=${encodeURIComponent(q)}`)
  }

  const initials =
    userName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? '')
      .join('') || portal[0].toUpperCase()

  // Build permission-filtered horizontal top navigation per portal
  const pickPermitted = (hrefs: string[]) =>
    allItems.filter((i) => hrefs.includes(i.href)).map((i) => ({ label: i.label, href: i.href }))

  const topItems: PortalTopItem[] =
    portal === 'student'
      ? [
          { id: 'home', label: 'Home', href: '/student', matchPrefixes: ['/student'] },
          { id: 'academics', label: 'Academics', href: '/student/academics', matchPrefixes: ['/student/academics', '/student/courses'] },
          {
            id: 'portfolio',
            label: 'Portfolio',
            matchPrefixes: ['/student/achievements', '/student/certifications', '/student/projects', '/student/research', '/student/career', '/student/documents', '/student/resume', '/student/profile'],
            menuItems: pickPermitted([
              '/student/achievements',
              '/student/certifications',
              '/student/projects',
              '/student/research',
              '/student/career',
              '/student/documents',
              '/student/resume',
              '/student/profile',
              '/student/courses',
            ]),
          },
          ...(permittedHrefs.has('/student/events')
            ? [{ id: 'events', label: 'Events', href: '/student/events', matchPrefixes: ['/student/events'] }]
            : []),
        ]
      : portal === 'faculty'
        ? [
            { id: 'home', label: 'Home', href: '/faculty', matchPrefixes: ['/faculty'] },
            {
              id: 'teaching',
              label: 'Teaching',
              href: '/faculty/experience',
              matchPrefixes: ['/faculty/experience', '/faculty/courses'],
            },
            { id: 'research', label: 'Research', href: '/faculty/research', matchPrefixes: ['/faculty/research'] },
            {
              id: 'portfolio',
              label: 'Portfolio',
              matchPrefixes: ['/faculty/profile', '/faculty/qualifications', '/faculty/development', '/faculty/consultancy', '/faculty/contributions', '/faculty/documents', '/faculty/cv'],
              menuItems: pickPermitted([
                '/faculty/profile',
                '/faculty/qualifications',
                '/faculty/development',
                '/faculty/consultancy',
                '/faculty/contributions',
                '/faculty/documents',
                '/faculty/cv',
                '/faculty/courses',
                '/responsibilities',
              ]),
            },
            ...(permittedHrefs.has('/faculty/events')
              ? [{ id: 'events', label: 'Events', href: '/faculty/events', matchPrefixes: ['/faculty/events'] }]
              : []),
          ]
        : [
            ...(permittedHrefs.has('/admin') ? [{ id: 'overview', label: 'Overview', href: '/admin', matchPrefixes: ['/admin'] }] : []),
            ...(pickPermitted(['/admin/students', '/admin/faculty', '/admin/people']).length > 0
              ? [{
                  id: 'people',
                  label: 'People',
                  matchPrefixes: ['/admin/students', '/admin/faculty', '/admin/people'],
                  menuItems: pickPermitted(['/admin/students', '/admin/faculty', '/admin/people']),
                }]
              : []),
            ...(pickPermitted(['/admin/verifications', '/admin/action-center', '/admin/events', '/admin/lifecycle', '/admin/departments', '/admin/courses']).length > 0
              ? [{
                  id: 'operations',
                  label: 'Operations',
                  matchPrefixes: ['/admin/verifications', '/admin/action-center', '/admin/events', '/admin/lifecycle', '/admin/departments', '/admin/courses'],
                  menuItems: pickPermitted(['/admin/verifications', '/admin/action-center', '/admin/events', '/admin/lifecycle', '/admin/departments', '/admin/courses']),
                }]
              : []),
            ...(pickPermitted(['/admin/reports', '/admin/packages', '/admin/inspections', '/admin/documents']).length > 0
              ? [{
                  id: 'reports',
                  label: 'Reports',
                  matchPrefixes: ['/admin/reports', '/admin/packages', '/admin/inspections', '/admin/documents'],
                  menuItems: pickPermitted(['/admin/reports', '/admin/packages', '/admin/inspections', '/admin/documents']),
                }]
              : []),
            ...(pickPermitted(['/admin/imports', '/admin/access-management', '/admin/settings']).length > 0
              ? [{
                  id: 'management',
                  label: 'Management',
                  matchPrefixes: ['/admin/imports', '/admin/access-management', '/admin/settings'],
                  menuItems: pickPermitted(['/admin/imports', '/admin/access-management', '/admin/settings']),
                }]
              : []),
          ]

  const isTopItemActive = (item: PortalTopItem) => {
    if (item.href && (item.href === `/${portal}` ? pathname === item.href : pathname.startsWith(item.href))) {
      return true
    }
    return item.matchPrefixes.some((p) => (p === `/${portal}` ? pathname === p : pathname.startsWith(p)))
  }

  const isWideAdmin = portal === 'admin' && WIDE_ADMIN_PREFIXES.some((p) => pathname.startsWith(p))
  const showDemoBanner =
    process.env.NEXT_PUBLIC_ATTAINLY_DEMO_MODE === 'true' ||
    userEmail.toLowerCase().endsWith('.attainly.demo') ||
    institutionName.includes('(Synthetic Demo)')

  const activeSheetItems = createItems
  const portfolio = topItems.find((item) => item.id === 'portfolio')?.menuItems ?? []

  // Native disclosures and server-rendered anchors remain usable before
  // hydration. Enhance them with outside-click and keyboard dismissal.
  useEffect(() => {
    function dismiss(event: Event) {
      for (const menu of document.querySelectorAll<HTMLDetailsElement>('details[data-portal-menu][open]')) {
        if (!menu.contains(event.target as Node)) menu.open = false
      }
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
    }
  }, [])

  function destinations(items: Array<{ label: string; href: string }>) {
    return items.map((item) => (
      <Link
        key={item.href}
        {...portalLink(item.href)}
        prefetch={false}
        aria-current={pathname === item.href ? 'page' : undefined}
        onClick={(event) => {
          const menu = event.currentTarget.closest('details')
          if (menu) menu.open = false
        }}
        className={`flex min-h-[44px] items-center rounded-xl px-3 py-2 text-[15px] font-medium transition ${
          pathname === item.href || (item.href !== `/${portal}` && pathname.startsWith(item.href + '/'))
            ? 'bg-[var(--pale)] font-semibold text-[var(--focus)]'
            : 'text-foreground hover:bg-[var(--canvas)]'
        }`}
      >
        {item.label}
      </Link>
    ))
  }

  function mobileMenu(label: string, icon: ReactNode, items: Array<{ label: string; href: string }>) {
    return (
      <details data-portal-menu="" name="portal-nav" className="flex-1">
        <summary className="flex min-h-[54px] cursor-pointer list-none flex-col items-center justify-center gap-1 text-xs font-semibold text-[var(--subtle)] [&::-webkit-details-marker]:hidden">
          {icon}<span>{label}</span>
        </summary>
        <div className="absolute inset-x-0 bottom-full max-h-[75dvh] overflow-y-auto rounded-t-2xl border border-[var(--stroke)] bg-[var(--surface)] p-3 shadow-xl">
          {destinations(items)}
        </div>
      </details>
    )
  }

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 870px)')
    const sync = () => setIsMobileViewport(mq.matches)
    sync()
    const onBreakpointChange = () => {
      document.querySelectorAll<HTMLDetailsElement>('details[data-portal-menu][open]').forEach((menu) => {
        menu.open = false
      })
      setIsMobileViewport(mq.matches)
      setOpenMenu(null)
    }
    mq.addEventListener('change', onBreakpointChange)
    return () => mq.removeEventListener('change', onBreakpointChange)
  }, [])

  useEffect(() => {
    if (!openMenu || isMobileViewport) return
    const onPointerDown = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenMenu(null)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [openMenu, isMobileViewport])

  const isMobileSheetOpen = Boolean(
    isMobileViewport && openMenu === 'add' && activeSheetItems.length > 0,
  )

  useEffect(() => {
    if (openMenu && !prevMenuRef.current) {
      lastFocusedRef.current = document.activeElement as HTMLElement | null
    }
    if (!openMenu && prevMenuRef.current) {
      const target = lastFocusedRef.current
      lastFocusedRef.current = null
      if (target && typeof target.focus === 'function') {
        requestAnimationFrame(() => target.focus())
      }
    }
    prevMenuRef.current = openMenu
  }, [openMenu])

  useEffect(() => {
    if (isMobileSheetOpen) {
      requestAnimationFrame(() => sheetCloseRef.current?.focus())
    }
  }, [isMobileSheetOpen])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpenMenu('search')
        requestAnimationFrame(() => searchInputRef.current?.focus())
        return
      }
      if (e.key === 'Escape') {
        const menu = document.querySelector<HTMLDetailsElement>('details[data-portal-menu][open]')
        if (menu) {
          menu.open = false
          menu.querySelector('summary')?.focus()
        }
        setOpenMenu(null)
        return
      }
      if (e.key === 'Tab' && isMobileSheetOpen && sheetPanelRef.current) {
        const focusables = sheetPanelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isMobileSheetOpen])

  return (
    <div className={styles.workspace}>
      <header ref={headerRef} className="sticky top-0 z-40 border-b border-[var(--stroke)] bg-[var(--surface)]">
        <div className="mx-auto flex h-[64px] w-full max-w-[1360px] items-center gap-2 px-3 sm:px-4 min-[871px]:h-[76px] min-[871px]:gap-2 lg:gap-5 lg:px-6">
          <Link
            {...portalLink(`/${portal}`)}
            prefetch={false}
            aria-label="Attainly workspace home"
            className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
          >
            <AttainlyLogo size="md" wordmarkClassName="min-[871px]:hidden lg:inline" />
          </Link>

          {/* Desktop Horizontal Navigation */}
          <nav aria-label={`${meta.label} navigation`} className="hidden h-full items-center gap-2 min-[871px]:flex lg:gap-3 xl:gap-5">
            {topItems.map((item) => {
              const active = isTopItemActive(item)
              if (item.menuItems && item.menuItems.length > 0) {
                return (
                  <details key={item.id} name="portal-nav" data-portal-menu="" className="relative h-full">
                    <summary
                      onClick={() => setOpenMenu(null)}
                      className={`relative flex h-full cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center gap-1 whitespace-nowrap text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] lg:text-[14px] xl:gap-1.5 xl:text-[15px] ${
                        active ? 'text-foreground' : 'text-[var(--subtle)] hover:text-foreground'
                      }`}
                    >
                      <span>{item.label}</span>
                      <ChevronDown size={15} aria-hidden="true" />
                      {active && <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t bg-[#ff6036]" aria-hidden="true" />}
                    </summary>
                    <div className={`absolute top-[calc(100%+6px)] z-50 max-h-[75dvh] w-72 overflow-y-auto rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] p-2 shadow-xl ${item.id === 'management' ? 'right-0' : 'left-0'}`}>
                      {destinations(item.menuItems)}
                    </div>
                  </details>
                )
              }

              return (
                <Link
                  key={item.id}
                  {...portalLink(item.href ?? `/${portal}`)}
                  prefetch={false}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex h-full items-center whitespace-nowrap text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] lg:text-[14px] xl:text-[15px] ${
                    active ? 'text-foreground' : 'text-[var(--subtle)] hover:text-foreground'
                  }`}
                >
                  {item.label}
                  {active && <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t bg-[#ff6036]" aria-hidden="true" />}
                </Link>
              )
            })}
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
              aria-label={meta.searchPlaceholder}
              aria-expanded={openMenu === 'search'}
              onClick={() => {
                setOpenMenu((m) => (m === 'search' ? null : 'search'))
                setTimeout(() => searchInputRef.current?.focus(), 40)
              }}
              className="flex min-h-10 min-w-10 items-center justify-center rounded-xl text-foreground hover:bg-[var(--canvas)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] sm:min-h-11 sm:min-w-11"
            >
              <Search size={18} aria-hidden="true" />
            </button>

            <Link
              {...portalLink(meta.notificationsHref)}
              prefetch={false}
              aria-label="Notifications"
              title="Notifications"
              className="relative flex min-h-10 min-w-10 items-center justify-center rounded-xl text-foreground hover:bg-[var(--canvas)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] sm:min-h-11 sm:min-w-11"
            >
              <Bell size={18} aria-hidden="true" />
            </Link>

            <div className="hidden sm:block min-[871px]:hidden xl:block">
              <InstallPrompt compact />
            </div>
            <AssistantTrigger roleLabel={roleLabel} />
            <ThemeToggle />

            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'profile' ? null : 'profile'))}
                aria-label="Account menu"
                aria-expanded={openMenu === 'profile'}
                aria-haspopup="menu"
                className="flex size-10 items-center justify-center rounded-full bg-[#dce4ff] text-xs font-bold text-[#23368a] transition hover:bg-[#c3d1fe] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] dark:bg-[#293458] dark:text-[#dbe4ff] sm:size-11 sm:text-sm"
              >
                {initials}
              </button>

              {openMenu === 'profile' && (
                <div
                  role="menu"
                  className="absolute right-0 top-[calc(100%+8px)] z-50 w-64 rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] p-2 shadow-xl"
                >
                  <div className="border-b border-[var(--stroke)] px-3 py-2.5">
                    <p className="truncate text-[15px] font-semibold text-foreground">{userName}</p>
                    <p className="truncate text-[13px] text-[var(--subtle)]">{userEmail}</p>
                    <p className="mt-1 truncate text-[12px] font-medium text-[var(--subtle)]">
                      {roleLabel} · {institutionName}
                    </p>
                  </div>
                  <div className="mt-1 space-y-0.5">
                    {portal !== 'admin' && (
                      <Link
                        {...portalLink(`/${portal}/profile`)}
                        prefetch={false}
                        role="menuitem"
                        onClick={() => setOpenMenu(null)}
                        className="flex min-h-[44px] items-center gap-2 rounded-xl px-3 py-2 text-[15px] font-medium text-foreground hover:bg-[var(--canvas)]"
                      >
                        <UserCircle size={16} aria-hidden="true" /> My Profile
                      </Link>
                    )}
                    <Link
                      {...portalLink(`/${portal}`)}
                      prefetch={false}
                      role="menuitem"
                      onClick={() => setOpenMenu(null)}
                      className="flex min-h-[44px] items-center gap-2 rounded-xl px-3 py-2 text-[15px] font-medium text-foreground hover:bg-[var(--canvas)]"
                    >
                      <Home size={16} aria-hidden="true" /> Workspace Overview
                    </Link>
                    <Link
                      {...portalLink('/')}
                      prefetch={false}
                      role="menuitem"
                      onClick={() => setOpenMenu(null)}
                      className="flex min-h-[44px] items-center gap-2 rounded-xl px-3 py-2 text-[15px] font-medium text-foreground hover:bg-[var(--canvas)]"
                    >
                      <Settings2 size={16} aria-hidden="true" /> Attainly Home
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null)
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

            {createItems.length > 0 && (
              <div className="relative hidden min-[871px]:block">
                <button
                  type="button"
                  aria-label={portal === 'admin' ? 'Quick actions' : 'Add record'}
                  aria-expanded={openMenu === 'add'}
                  aria-haspopup="menu"
                  onClick={() => setOpenMenu((m) => (m === 'add' ? null : 'add'))}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--ink)] px-2.5 text-sm font-semibold text-[var(--surface)] shadow-sm transition hover:bg-[#394edb] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] xl:min-h-[46px] xl:gap-2 xl:px-4 xl:text-[15px]"
                >
                  <Plus size={17} aria-hidden="true" />
                  <span className="hidden xl:inline">{portal === 'admin' ? 'Quick actions' : 'Add record'}</span>
                </button>

                {openMenu === 'add' && (
                  <div
                    role="menu"
                    className="absolute right-0 top-[calc(100%+8px)] z-50 w-72 rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] p-2 shadow-xl"
                  >
                    {createItems.map((c) => (
                      <Link
                        key={c.href}
                        {...portalLink(c.href)}
                        prefetch={false}
                        role="menuitem"
                        onClick={() => setOpenMenu(null)}
                        className="block rounded-xl px-3 py-2.5 hover:bg-[var(--canvas)]"
                      >
                        <div className="text-[15px] font-semibold text-foreground">{c.label}</div>
                        <div className="text-[13px] text-[var(--subtle)]">{c.hint}</div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Expandable Search Bar */}
        {openMenu === 'search' && (
          <div className="border-t border-[var(--stroke)] bg-[var(--surface)] py-3">
            <div className="mx-auto w-[min(1176px,92%)]">
              <form onSubmit={handleSearchSubmit} className="relative flex items-center gap-2">
                <Search size={18} className="pointer-events-none absolute left-3.5 text-[var(--subtle)]" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder={meta.searchPlaceholder}
                  aria-label={meta.searchPlaceholder}
                  className="min-h-[46px] w-full rounded-xl border border-[var(--stroke)] bg-[var(--canvas)] pl-11 pr-4 text-base text-foreground outline-none focus-visible:border-[var(--focus)] focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
                />
                <button
                  type="button"
                  aria-label="Close search"
                  onClick={() => setOpenMenu(null)}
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
                      {...portalLink(r.href)}
                      prefetch={false}
                      onClick={() => setOpenMenu(null)}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-[var(--canvas)]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[15px] font-semibold text-foreground">{r.title}</div>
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
        {pending && (
          <div role="status" className="absolute inset-x-0 top-full bg-[var(--surface)] px-4 py-2 text-center text-sm shadow">
            {slow ? (
              <>Taking longer than expected. <a className="font-semibold underline" href={destination}>Open page directly</a></>
            ) : 'Opening page…'}
          </div>
        )}
      </header>

      <main inert={isMobileSheetOpen ? true : undefined} className={isWideAdmin ? styles.contentWide : styles.content}>{children}</main>

      {/* Mobile Bottom Sheet for Menus & Quick Actions */}
      {isMobileSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/40 min-[871px]:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Portal navigation menu"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpenMenu(null)
          }}
        >
          <div
            ref={sheetPanelRef}
            className="max-h-[82dvh] w-full overflow-y-auto rounded-t-[22px] bg-[var(--surface)] p-5 pb-[calc(24px+env(safe-area-inset-bottom))] shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-bold text-foreground">
                {portal === 'admin' ? 'Quick actions' : 'Add record'}
              </h2>
              <button
                ref={sheetCloseRef}
                type="button"
                aria-label="Close menu"
                onClick={() => setOpenMenu(null)}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[var(--subtle)] hover:bg-[var(--canvas)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              >
                <X size={20} />
              </button>
            </div>
            <div className="space-y-1">
              {activeSheetItems.map((item) => (
                <Link
                  key={item.href}
                  {...portalLink(item.href)}
                  prefetch={false}
                  onClick={() => setOpenMenu(null)}
                  className={`block rounded-xl px-3.5 py-3 ${
                    pathname === item.href || (item.href !== `/${portal}` && pathname.startsWith(item.href))
                      ? 'bg-[var(--pale)] font-semibold text-[var(--focus)]'
                      : 'text-foreground hover:bg-[var(--canvas)]'
                  }`}
                >
                  <div className="text-base font-medium">{item.label}</div>
                  {'hint' in item && typeof item.hint === 'string' && item.hint && (
                    <div className="text-sm text-[var(--subtle)]">{item.hint}</div>
                  )}
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Fixed Safe-Area Bottom Navigation */}
      <nav
        inert={isMobileSheetOpen ? true : undefined}
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t border-[var(--stroke)] bg-[var(--surface)] py-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] min-[871px]:hidden"
      >
        {portal === 'student' && (
          <>
            <Link {...portalLink('/student')} prefetch={false} aria-current={pathname === '/student' ? 'page' : undefined} className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${pathname === '/student' ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'}`}>
              <Home size={19} aria-hidden="true" /><span>Home</span>
            </Link>
            <Link {...portalLink('/student/academics')} prefetch={false} aria-current={pathname.startsWith('/student/academics') ? 'page' : undefined} className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${pathname.startsWith('/student/academics') ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'}`}>
              <BookOpen size={19} aria-hidden="true" /><span>Academics</span>
            </Link>
            <button type="button" aria-label="Add record" onClick={() => setOpenMenu((m) => (m === 'add' ? null : 'add'))} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--ink)] text-[var(--surface)] shadow-sm">
              <Plus size={22} aria-hidden="true" />
            </button>
            {mobileMenu('Portfolio', <Briefcase size={19} aria-hidden="true" />, portfolio)}
            <Link {...portalLink('/student/events')} prefetch={false} aria-current={pathname.startsWith('/student/events') ? 'page' : undefined} className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${pathname.startsWith('/student/events') ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'}`}>
              <CalendarDays size={19} aria-hidden="true" /><span>Events</span>
            </Link>
          </>
        )}

        {portal === 'faculty' && (
          <>
            <Link {...portalLink('/faculty')} prefetch={false} aria-current={pathname === '/faculty' ? 'page' : undefined} className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${pathname === '/faculty' ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'}`}>
              <Home size={19} aria-hidden="true" /><span>Home</span>
            </Link>
            <Link {...portalLink('/faculty/experience')} prefetch={false} aria-current={pathname.startsWith('/faculty/experience') ? 'page' : undefined} className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${pathname.startsWith('/faculty/experience') ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'}`}>
              <BookOpen size={19} aria-hidden="true" /><span>Teaching</span>
            </Link>
            <button type="button" aria-label="Add record" onClick={() => setOpenMenu((m) => (m === 'add' ? null : 'add'))} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--ink)] text-[var(--surface)] shadow-sm">
              <Plus size={22} aria-hidden="true" />
            </button>
            <Link {...portalLink('/faculty/research')} prefetch={false} aria-current={pathname.startsWith('/faculty/research') ? 'page' : undefined} className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${pathname.startsWith('/faculty/research') ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'}`}>
              <FlaskConical size={19} aria-hidden="true" /><span>Research</span>
            </Link>
            {mobileMenu('Portfolio', <Briefcase size={19} aria-hidden="true" />, [...portfolio, ...pickPermitted(['/faculty/events'])])}
          </>
        )}

        {portal === 'admin' && (
          <>
            <Link {...portalLink('/admin')} prefetch={false} aria-current={pathname === '/admin' ? 'page' : undefined} className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${pathname === '/admin' ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'}`}>
              <Home size={19} aria-hidden="true" /><span>Overview</span>
            </Link>
            {permittedHrefs.has('/admin/verifications') && (
              <Link {...portalLink('/admin/verifications')} prefetch={false} aria-current={pathname.startsWith('/admin/verifications') ? 'page' : undefined} className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${pathname.startsWith('/admin/verifications') ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'}`}>
                <CheckSquare size={19} aria-hidden="true" /><span>Verify</span>
              </Link>
            )}
            <button type="button" aria-label="Quick actions" onClick={() => setOpenMenu((m) => (m === 'add' ? null : 'add'))} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--ink)] text-[var(--surface)] shadow-sm">
              <Plus size={22} aria-hidden="true" />
            </button>
            {permittedHrefs.has('/admin/students') ? (
              mobileMenu('People', <UsersRound size={19} aria-hidden="true" />, pickPermitted(['/admin/students', '/admin/faculty', '/admin/people']))
            ) : permittedHrefs.has('/admin/reports') ? (
              <Link {...portalLink('/admin/reports')} prefetch={false} aria-current={pathname.startsWith('/admin/reports') ? 'page' : undefined} className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold ${pathname.startsWith('/admin/reports') ? 'text-[var(--focus)]' : 'text-[var(--subtle)]'}`}>
                <BarChart3 size={19} aria-hidden="true" /><span>Reports</span>
              </Link>
            ) : null}
            {mobileMenu('More', <LayoutGrid size={19} aria-hidden="true" />, allItems)}
          </>
        )}
      </nav>
      <SessionGuard />
    </div>
  )
}
