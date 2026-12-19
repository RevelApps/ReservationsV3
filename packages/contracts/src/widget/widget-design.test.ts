import { describe, expect, it } from 'vitest';
import { buttonTextColour, contrastRatio, defaultWidgetDesign, WidgetDesign } from './widget-design.ts';

// FEAT-021: the design document, its starting value and the automatic button text (AC-5).

const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();

describe('the widget design', () => {
  it('starts from the look settings and is a valid design', () => {
    const design = defaultWidgetDesign({ accent: '#1f5f4a', headings: 'serif', corners: 16 });
    expect(WidgetDesign.parse(design)).toEqual(design);
    expect(design.palette).toMatchObject({ button: '#1F5F4A', accent: '#1F5F4A', page: null });
    expect(design.font).toBe('classic_serif');
    expect(design.corners).toBe(16);
    expect(defaultWidgetDesign({ accent: 'not a colour', headings: 'sans', corners: 8 }).palette.button).toBe(
      '#7D7B57',
    );
  });

  it('refuses unknown fields and values out of range', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    expect(WidgetDesign.safeParse({ ...design, extra: 1 }).success).toBe(false);
    expect(WidgetDesign.safeParse({ ...design, corners: 25 }).success).toBe(false);
    expect(WidgetDesign.safeParse({ ...design, palette: { ...design.palette, page: 'white' } }).success).toBe(false);
    expect(WidgetDesign.safeParse({ ...design, texts: { nl: { title: 'x'.repeat(81) } } }).success).toBe(false);
  });

  it('a package price may say per person or per reservation; an older package reads without it (ZC item 9)', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    const TYPE = '0190a000-0000-7000-8000-000000000001';
    const withItem = (item: Record<string, unknown>) => ({
      ...design,
      packages: { ...design.packages, items: { [TYPE]: item } },
    });
    const old = WidgetDesign.parse(withItem({ description: {}, priceCents: 6500, photo: null }));
    expect(old.packages.items[TYPE]?.priceBasis).toBeNull();
    const perPerson = WidgetDesign.parse(withItem({ description: {}, priceCents: 6500, priceBasis: 'per_person' }));
    expect(perPerson.packages.items[TYPE]).toEqual({
      description: {},
      priceCents: 6500,
      priceBasis: 'per_person',
      photo: null,
    });
    const unknown = withItem({ description: {}, priceCents: 6500, priceBasis: 'per_table' });
    expect(WidgetDesign.safeParse(unknown).success).toBe(false);
  });

  it('automatic button text reaches at least 4.5:1 on every grey and a spread of colours (AC-5)', () => {
    const colours: string[] = [];
    for (let v = 0; v <= 255; v += 1) colours.push(hex(v, v, v));
    for (let r = 0; r <= 255; r += 17)
      for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) colours.push(hex(r, g, b));
    for (const button of colours) {
      const ink = buttonTextColour({ buttonText: 'auto', palette: { button } as WidgetDesign['palette'] });
      expect(contrastRatio(button, ink), button).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('white and black are used as chosen', () => {
    const palette = { button: '#FFFFFF' } as WidgetDesign['palette'];
    expect(buttonTextColour({ buttonText: 'white', palette })).toBe('#FFFFFF');
    expect(buttonTextColour({ buttonText: 'black', palette })).toBe('#000000');
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
  });
});
