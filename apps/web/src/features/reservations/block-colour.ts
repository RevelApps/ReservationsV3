import type { Reservation, ReservationType } from '@guestit/contracts';

/**
 * The time matrix's block colours as in the prototype v48 (FEAT-024 P2;
 * `typeFel`, `tekstOp`, `TAGICON`): the reservation type's colour made
 * saturated and dark enough for white text; slate without a type, amber for
 * a walk-in. The configured colour stays the source.
 */
export const TYPE_NONE = '#4A5568';
export const TYPE_WALKIN = '#B7791F';

/** The colour of a booking, as its block in the planner. */
export function bookingColour(
  r: Pick<Reservation, 'reservationTypeId' | 'source'>,
  types: readonly Pick<ReservationType, 'id' | 'colour'>[],
): string {
  const type = types.find((x) => x.id === r.reservationTypeId);
  return type ? vividColour(type.colour) : r.source === 'walkin' ? TYPE_WALKIN : TYPE_NONE;
}

export function vividColour(hex: string | null | undefined): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return TYPE_NONE;
  const n = parseInt(m[1]!, 16);
  const R = (n >> 16) / 255;
  const G = ((n >> 8) & 255) / 255;
  const B = (n & 255) / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const d = max - min;
  let h = 0;
  if (d) {
    h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = d ? 0.72 : 0;
  // Yellow and green a little darker, for contrast.
  const l = h > 40 && h < 200 ? 0.33 : 0.42;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const k = l - c / 2;
  const [r1, g1, b1] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return `#${[r1, g1, b1]
    .map((v) =>
      Math.round((v + k) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** White when it reaches 4.5:1 on the colour, else the ink. */
export function textOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
  return 1.05 / (L + 0.05) >= 4.5 ? '#FFFFFF' : '#1F1F1C';
}

/** One prominent tag on a block, in the prototype's order (Dutch and English names). */
const TAG_ICONS: [RegExp, string][] = [
  [/^(allergie|allergy|allergies)$/i, '⚠'],
  [/^(rolstoel(toegang)?|wheelchair( access)?)$/i, '♿'],
  [/^(verjaardag|birthday)$/i, '🎂'],
  [/^(jubileum|anniversary)$/i, '🎂'],
  [/^vip$/i, '★'],
  [/^(aanbetaald|deposit( paid)?)$/i, '€'],
  [/^(zakelijk|business)$/i, '▣'],
];

export function topTag(tags: readonly string[]): { name: string; icon: string } | null {
  for (const [pattern, icon] of TAG_ICONS) {
    const name = tags.find((tag) => pattern.test(tag.trim()));
    if (name) return { name, icon };
  }
  return tags[0] ? { name: tags[0], icon: '•' } : null;
}
