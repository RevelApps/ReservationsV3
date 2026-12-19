// Which mark to use where (guestit. one, brand rules § Woordmerk and § Icoon). Framework-free: any app can call it.
import { brand } from './tokens'

export type MarkKind = 'wordmark' | 'bow'
export type MarkVariant = 'ink' | 'white' | 'mono-black' | 'mono-white'

/** The wordmark needs at least 128 CSS px of width; below that the bow (strikje). Ink on light, white on dark. */
export function pickMark(widthPx: number, background: 'light' | 'dark', mono = false): { kind: MarkKind; variant: MarkVariant; file: string } {
  const kind: MarkKind = widthPx >= brand.wordmark.minWidthPx ? 'wordmark' : 'bow'
  const variant: MarkVariant = mono ? (background === 'dark' ? 'mono-white' : 'mono-black') : background === 'dark' ? 'white' : 'ink'
  return { kind, variant, file: `svg/guestit-${kind === 'wordmark' ? 'one' : 'bow'}-${variant}.svg` }
}

/** The wordmark's height at a given width, on its true aspect ratio (825 × 146). */
export function wordmarkHeight(widthPx: number): number {
  return Math.round((widthPx * brand.wordmark.height) / brand.wordmark.width)
}

/** App icon: `square` where the platform masks the icon itself (iOS, Android adaptive), otherwise the rounded one. */
export function appIcon(platformMasks: boolean, size: 16 | 32 | 48 | 128 | 180 | 192 | 512 | 1024): string {
  if (platformMasks) return 'app/guestit-one-square-1024.png'
  return `app/guestit-one-rounded-${size}.png`
}
