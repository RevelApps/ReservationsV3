/** Display hints from the session's reported user agent, never a verified device identity. */
export function sessionDevice(userAgent: string | null) {
  const ua = userAgent ?? '';
  const device = /iPad/i.test(ua)
    ? 'ipad'
    : /iPhone|iPod/i.test(ua)
      ? 'iphone'
      : /Android/i.test(ua)
        ? 'android'
        : /Windows/i.test(ua)
          ? 'windows'
          : /Macintosh|Mac OS X/i.test(ua)
            ? 'mac'
            : /Linux/i.test(ua)
              ? 'linux'
              : 'unknown';
  const browser = /Edg(?:e|A|iOS)?\//i.test(ua)
    ? 'edge'
    : /OPR\/|Opera\//i.test(ua)
      ? 'opera'
      : /Firefox\/|FxiOS\//i.test(ua)
        ? 'firefox'
        : /Chrome\/|CriOS\//i.test(ua)
          ? 'chrome'
          : /Version\/.*Safari\//i.test(ua)
            ? 'safari'
            : 'unknown';
  const icon = device === 'ipad' ? 'tablet' : device === 'iphone' || device === 'android' ? 'mobile' : 'monitor';
  return { device, browser, icon } as const;
}
