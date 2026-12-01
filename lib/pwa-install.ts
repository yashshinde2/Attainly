export type PwaPlatform = 'ios' | 'android' | 'macos' | 'windows' | 'linux' | 'other'

export interface PwaInstallGuide {
  platform: PwaPlatform
  title: string
  subtitle: string
  steps: string[]
  note?: string
}

/**
 * Detects the client platform/browser from userAgent & touch points to provide
 * accurate fallback installation steps when native `beforeinstallprompt` is unavailable.
 */
export function detectInstallGuide(userAgent: string, maxTouchPoints = 0): PwaInstallGuide {
  const ua = userAgent || ''
  const isIPadOs = /Macintosh/i.test(ua) && maxTouchPoints > 1
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || isIPadOs

  if (isIOS) {
    const isCriOS = /CriOS/i.test(ua)
    const isEdgiOS = /EdgiOS/i.test(ua)
    const browserName = isCriOS ? 'Chrome' : isEdgiOS ? 'Edge' : 'Safari'
    return {
      platform: 'ios',
      title: 'Install Attainly on iPhone & iPad',
      subtitle: `Add Attainly to your Home Screen from ${browserName} for a full-screen app experience.`,
      steps: [
        `Tap the Share button (square with an upward arrow) in ${browserName}'s toolbar.`,
        'Scroll down and tap "Add to Home Screen".',
        'Tap "Add" in the top-right corner to install Attainly.',
      ],
      note: isCriOS || isEdgiOS
        ? 'If "Add to Home Screen" is not visible in this browser version, open this page in Safari and repeat the steps above.'
        : undefined,
    }
  }

  if (/Android/i.test(ua)) {
    return {
      platform: 'android',
      title: 'Install Attainly on Android',
      subtitle: 'Install Attainly from Chrome or Edge for fast home-screen launch.',
      steps: [
        'Tap the browser menu button (⋮) in the top-right corner.',
        'Select "Install app" or "Add to Home screen".',
        'Confirm by tapping "Install".',
      ],
      note: 'If you previously dismissed the install banner, Chrome may temporarily hide the automatic prompt; using the browser menu works anytime.',
    }
  }

  if (/Macintosh|Mac OS X/i.test(ua)) {
    const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(ua)
    if (isSafari) {
      return {
        platform: 'macos',
        title: 'Install Attainly on macOS (Safari)',
        subtitle: 'Add Attainly to your Mac Dock as a standalone web app.',
        steps: [
          'Click the Share button in Safari’s toolbar (or open the File menu).',
          'Choose "Add to Dock…".',
          'Click "Add" to launch Attainly directly from your Dock.',
        ],
      }
    }
    return {
      platform: 'macos',
      title: 'Install Attainly on macOS',
      subtitle: 'Install Attainly from Chrome or Edge for standalone desktop access.',
      steps: [
        'Click the Install icon in the right side of the address bar, or open the browser menu (⋮ / ⋯).',
        'Select "Install Attainly…" (or "Apps → Install this site as an app").',
        'Click "Install" to add Attainly to your Applications and Dock.',
      ],
    }
  }

  if (/Windows/i.test(ua)) {
    return {
      platform: 'windows',
      title: 'Install Attainly on Windows',
      subtitle: 'Install Attainly from Chrome or Edge as a standalone desktop app.',
      steps: [
        'Click the Install icon in the right side of the address bar, or open the browser menu (⋮ / ⋯).',
        'Select "Install Attainly…" (or "Apps → Install this site as an app").',
        'Click "Install" to pin Attainly to your Start menu or taskbar.',
      ],
    }
  }

  if (/Linux/i.test(ua)) {
    return {
      platform: 'linux',
      title: 'Install Attainly on Linux',
      subtitle: 'Install Attainly from Chrome, Chromium, or Edge.',
      steps: [
        'Click the Install icon in the address bar, or open the browser menu (⋮ / ⋯).',
        'Select "Install Attainly…" (or "Cast, save, and share → Install page as app").',
        'Click "Install" to create a standalone desktop launcher.',
      ],
    }
  }

  return {
    platform: 'other',
    title: 'Install Attainly',
    subtitle: 'Use your browser’s install or Add to Home Screen option.',
    steps: [
      'Open your browser menu or look for the Install icon in the address bar.',
      'Select "Install app" or "Add to Home Screen".',
      'Confirm to launch Attainly in standalone mode.',
    ],
  }
}
