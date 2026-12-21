// React building blocks of guestit. one: the mark (wordmark or bow, chosen by width and background) and the module name
// beside it. The mark is always the original SVG on its true ratio, never text or CSS. Needs a bundler that turns an
// imported .svg into a URL (Vite does).
import bowInk from '../svg/guestit-bow-ink.svg'
import bowWhite from '../svg/guestit-bow-white.svg'
import oneInk from '../svg/guestit-one-ink.svg'
import oneWhite from '../svg/guestit-one-white.svg'
import { brand } from '../tokens'

const FILES = { wordmark: { ink: oneInk, white: oneWhite }, bow: { ink: bowInk, white: bowWhite } } as const

interface MarkProps {
  /** CSS px the mark may take in width; below 128 it becomes the bow */
  width: number
  background: 'light' | 'dark'
  /** accessible name; defaults to "guestit. one" */
  label?: string
  className?: string
}

export function GuestitMark({ width, background, label = brand.name, className }: MarkProps) {
  const kind = width >= brand.wordmark.minWidthPx ? 'wordmark' : 'bow'
  const variant = background === 'dark' ? 'white' : 'ink'
  const height = kind === 'wordmark' ? Math.round((width * brand.wordmark.height) / brand.wordmark.width) : width
  return (
    <img
      className={className}
      src={FILES[kind][variant]}
      width={width}
      height={height}
      alt={label}
      draggable={false}
      data-guestit-mark={kind}
    />
  )
}

/** The module's short name (POS, Book, Teams, Control …), kept apart from the wordmark as the brand rules ask. */
export function ModuleName({ name, className }: { name: string; className?: string }) {
  return (
    <span className={className} data-guestit-module={name}>
      {name}
    </span>
  )
}
