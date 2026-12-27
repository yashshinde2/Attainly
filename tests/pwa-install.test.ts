import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { detectInstallGuide } from '../lib/pwa-install'

const ROOT = process.cwd()

test('PWA platform guide detects iPhone/iPad Safari & Chrome and returns Share -> Add to Home Screen steps', () => {
  const iosSafari = detectInstallGuide(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    5,
  )
  assert.equal(iosSafari.platform, 'ios')
  assert.ok(iosSafari.steps.some((s) => s.includes('Share')))
  assert.ok(iosSafari.steps.some((s) => s.includes('Add to Home Screen')))

  const iosChrome = detectInstallGuide(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.6422.80 Mobile/15E148 Safari/604.1',
    5,
  )
  assert.equal(iosChrome.platform, 'ios')
  assert.ok(iosChrome.subtitle.includes('Chrome'))
  assert.ok(iosChrome.steps.some((s) => s.includes('Add to Home Screen')))

  const ipadDesktopMode = detectInstallGuide(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    5,
  )
  assert.equal(ipadDesktopMode.platform, 'ios')
})

test('PWA platform guide covers Android, Windows, macOS (Safari & Chromium), and Linux', () => {
  const android = detectInstallGuide(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
    5,
  )
  assert.equal(android.platform, 'android')
  assert.ok(android.steps.some((s) => s.includes('Install app')))

  const macSafari = detectInstallGuide(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    0,
  )
  assert.equal(macSafari.platform, 'macos')
  assert.ok(macSafari.steps.some((s) => s.includes('Add to Dock')))

  const macChrome = detectInstallGuide(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    0,
  )
  assert.equal(macChrome.platform, 'macos')
  assert.ok(macChrome.steps.some((s) => s.includes('Install Attainly')))

  const windows = detectInstallGuide(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36 Edg/125.0.0.0',
    0,
  )
  assert.equal(windows.platform, 'windows')

  const linux = detectInstallGuide(
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    0,
  )
  assert.equal(linux.platform, 'linux')
})

test('PWA manifest, layout metadata, global provider, and portal InstallPrompt wiring are complete', () => {
  const manifest = readFileSync(join(ROOT, 'app/manifest.ts'), 'utf8')
  assert.ok(manifest.includes("id: '/'"), 'manifest must define stable id')
  assert.ok(manifest.includes("start_url: '/'"), 'manifest must define start_url')
  assert.ok(manifest.includes("scope: '/'"), 'manifest must define scope')
  assert.ok(manifest.includes('192x192'), 'manifest must include 192x192 icon')
  assert.ok(manifest.includes('512x512'), 'manifest must include 512x512 icon')
  assert.ok(manifest.includes('maskable'), 'manifest must include maskable icon')

  const layout = readFileSync(join(ROOT, 'app/layout.tsx'), 'utf8')
  assert.ok(layout.includes('appleWebApp'), 'layout.tsx must configure appleWebApp metadata')
  assert.ok(layout.includes('/apple-touch-icon.png'), 'layout.tsx must include 180x180 apple-touch-icon.png')

  const provider = readFileSync(join(ROOT, 'components/theme-provider.tsx'), 'utf8')
  assert.ok(provider.includes('PwaInstallProvider'), 'Root ThemeProvider must mount PwaInstallProvider')

  const installPrompt = readFileSync(join(ROOT, 'components/install-prompt.tsx'), 'utf8')
  assert.ok(installPrompt.includes('isStandalone || isInstalled'), 'InstallPrompt must only hide when installed/standalone')

  for (const file of ['app/page.tsx', 'app/login/page.tsx', 'components/shared/portal-shell.tsx']) {
    const src = readFileSync(join(ROOT, file), 'utf8')
    assert.ok(src.includes('InstallPrompt'), `${file} must render InstallPrompt`)
  }

  const pwaProvider = readFileSync(join(ROOT, 'components/pwa-install-provider.tsx'), 'utf8')
  assert.ok(layout.includes('__attainlyDeferredInstallPrompt'), 'layout.tsx must capture early beforeinstallprompt before hydration')
  assert.ok(pwaProvider.includes('__attainlyDeferredInstallPrompt'), 'PwaInstallProvider must consume early deferred prompt')
  assert.ok(pwaProvider.includes('promptEvent.prompt()'), 'triggerInstall must invoke prompt() directly from user gesture')
  assert.ok(pwaProvider.includes('appinstalled'), 'PwaInstallProvider must handle appinstalled')
})

test('PWA platform detection isolates Android/Windows touch devices from Apple iPadOS override', () => {
  const androidTouch = detectInstallGuide(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    5,
  )
  assert.equal(androidTouch.platform, 'android')
  assert.ok(androidTouch.steps.some((s) => /Install app/i.test(s)))

  const winTouch = detectInstallGuide(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    10,
  )
  assert.equal(winTouch.platform, 'windows')
})

test('Phase 13A.6: PwaInstallProvider exposes Install Now when prompt ready and hides InstallPrompt in standalone', () => {
  const pwaProvider = readFileSync(join(ROOT, 'components/pwa-install-provider.tsx'), 'utf8')
  const installPrompt = readFileSync(join(ROOT, 'components/install-prompt.tsx'), 'utf8')
  const manifestSrc = readFileSync(join(ROOT, 'app/manifest.ts'), 'utf8')

  assert.ok(pwaProvider.includes('Install Now'))
  assert.ok(pwaProvider.includes('checkStandaloneMode'))
  assert.ok(installPrompt.includes('if (!mounted || isStandalone || isInstalled) return null'))
  assert.match(manifestSrc, /id:\s*'\/'/)
  assert.match(manifestSrc, /start_url:\s*'\/'/)
  assert.match(manifestSrc, /scope:\s*'\/'/)
  assert.match(manifestSrc, /display:\s*'standalone'/)
  assert.match(manifestSrc, /192x192/)
  assert.match(manifestSrc, /512x512/)
  assert.match(manifestSrc, /maskable/)
})

test('Phase 13A.6 / 13C.9: PortalShell closes menus on navigation and avoids speculative private route requests', () => {
  const appShellSrc = readFileSync(join(ROOT, 'components/app-shell.tsx'), 'utf8')
  const portalShellSrc = readFileSync(join(ROOT, 'components/shared/portal-shell.tsx'), 'utf8')
  assert.ok(appShellSrc.includes('<PortalShell'))
  assert.match(portalShellSrc, /useEffect\(\(\)\s*=>\s*\{\s*setOpenMenu\(null\)\s*\},\s*\[pathname\]\)/)
  assert.ok(portalShellSrc.includes('prefetch={false}'))
  assert.doesNotMatch(portalShellSrc, /router\.prefetch\(/)
  assert.ok(portalShellSrc.includes('Open page directly'))
})

test('Portal navigation is present in server HTML and does not depend on an open React menu', () => {
  const shell = readFileSync(join(ROOT, 'components/shared/portal-shell.tsx'), 'utf8')
  assert.match(shell, /<details[^>]*data-portal-menu/)
  assert.match(shell, /<summary/)
  assert.ok(shell.includes("mobileMenu('People'"))
  assert.ok(shell.includes('destinations(item.menuItems)'))
  assert.doesNotMatch(shell, /openMenu === item\.id &&/)
})
