import { describe, it, expect } from 'vitest'
import { isIOSInAppBrowser, inAppHostName } from '@/lib/onboardingBreakout'

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const UA = {
  safari: `${IOS} Version/18.2 Mobile/15E148 Safari/604.1`,
  chromeIOS: `${IOS} CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1`,
  firefoxIOS: `${IOS} FxiOS/133.0 Mobile/15E148 Safari/605.1.15`,
  x: `${IOS} Mobile/15E148 Twitter for iPhone/10.70`,
  instagram: `${IOS} Mobile/15E148 Instagram 360.0.0.30.109 (iPhone15,2; iOS 18_2; en_US)`,
  facebook: `${IOS} Mobile/15E148 [FBAN/FBIOS;FBAV/493.0.0.48.110;FBBV/668484394]`,
  unknownApp: `${IOS} Mobile/15E148`,
  ipadSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  ipadX: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPad/10.70',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
}
const phone = { standalone: false, touchPoints: 5 }

describe('isIOSInAppBrowser', () => {
  it("spots X's, Instagram's, Facebook's and unnamed app browsers on iPhone", () => {
    for (const k of ['x', 'instagram', 'facebook', 'unknownApp']) {
      expect(isIOSInAppBrowser(UA[k], phone), k).toBe(true)
    }
  })

  it('leaves real iPhone browsers alone', () => {
    for (const k of ['safari', 'chromeIOS', 'firefoxIOS']) {
      expect(isIOSInAppBrowser(UA[k], phone), k).toBe(false)
    }
  })

  it('handles iPads asking for desktop pages', () => {
    expect(isIOSInAppBrowser(UA.ipadSafari, phone)).toBe(false)
    expect(isIOSInAppBrowser(UA.ipadX, phone)).toBe(true)
  })

  it('never fires on a Mac, on Android, or in a home-screen web app', () => {
    expect(isIOSInAppBrowser(UA.macChrome, { standalone: false, touchPoints: 0 })).toBe(false)
    const macAppWebView = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
    expect(isIOSInAppBrowser(macAppWebView, { standalone: false, touchPoints: 0 })).toBe(false)
    expect(isIOSInAppBrowser(UA.android, phone)).toBe(false)
    expect(isIOSInAppBrowser(UA.unknownApp, { standalone: true, touchPoints: 5 })).toBe(false)
  })
})

describe('inAppHostName', () => {
  it('names the host app when the user agent says it', () => {
    expect(inAppHostName(UA.x)).toBe('X')
    expect(inAppHostName(UA.instagram)).toBe('Instagram')
    expect(inAppHostName(UA.facebook)).toBe('Facebook')
    expect(inAppHostName(UA.unknownApp)).toBe(null)
  })
})
